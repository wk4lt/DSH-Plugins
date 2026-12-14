export function parseRemoteShorthand(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('ssh://')) {
    try {
      const parsed = new URL(trimmed);
      if (!parsed.hostname) return null;
      const remotePath = decodeURIComponent(parsed.pathname || '/');
      return { sshHost: parsed.hostname, remotePath };
    } catch {
      return null;
    }
  }
  if (trimmed.includes('://')) return null;
  const match = /^(?:([^@/:\\\s]+)@)?([A-Za-z0-9._-]+):((?:[A-Za-z]:[\\/]|\/).*)$/.exec(trimmed);
  if (!match) return null;
  const [, user, host, remotePath] = match;
  if (!user && host.length === 1 && /^[A-Za-z]$/.test(host)) return null;
  return { sshHost: host, remotePath };
}

export function normalizeHost(raw) {
  if (typeof raw !== 'string') return '';
  let value = raw.trim().toLowerCase();
  if (!value) return '';
  if (value.startsWith('ssh://')) value = value.slice(6);
  const slash = value.indexOf('/');
  if (slash !== -1) value = value.slice(0, slash);
  const at = value.lastIndexOf('@');
  if (at !== -1) value = value.slice(at + 1);
  if (value.startsWith('[')) {
    const close = value.indexOf(']');
    if (close !== -1) return value.slice(1, close);
  }
  const colon = value.lastIndexOf(':');
  if (colon !== -1 && /^\d+$/.test(value.slice(colon + 1))) {
    value = value.slice(0, colon);
  }
  return value;
}

export function normalizeMatchPath(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value) return null;
  value = value.replace(/\\/g, '/');
  if (/^\/[A-Za-z]:(?:\/|$)/.test(value)) {
    value = value.slice(1);
  }
  const isUnc = value.startsWith('//') && !value.startsWith('///');
  if (isUnc) {
    value = '//' + value.slice(2).replace(/\/+/g, '/');
  } else {
    value = value.replace(/\/+/g, '/');
  }
  if (/^[A-Za-z]:$/.test(value)) value += '/';
  if (value.length > 1 && value.endsWith('/') && !/^[A-Za-z]:\/$/.test(value) && value !== '//') {
    value = value.replace(/\/+$/, '');
  }
  const caseInsensitive = /^[A-Za-z]:\//.test(value) || isUnc;
  return {
    path: caseInsensitive ? value.toLowerCase() : value,
    caseInsensitive,
  };
}

export function matchPathPrefix(candidateRaw, prefixRaw) {
  const candidate = normalizeMatchPath(candidateRaw);
  const prefix = normalizeMatchPath(prefixRaw);
  if (!candidate || !prefix) return null;
  const ignoreCase = candidate.caseInsensitive || prefix.caseInsensitive;
  const c = ignoreCase ? candidate.path.toLowerCase() : candidate.path;
  const p = ignoreCase ? prefix.path.toLowerCase() : prefix.path;
  if (p === '/') {
    return c.startsWith('/') ? { matchedLength: 1, exact: c === '/' } : null;
  }
  if (c === p) {
    return { matchedLength: p.length, exact: true };
  }
  if (p.endsWith('/')) {
    return c.startsWith(p) ? { matchedLength: p.length, exact: false } : null;
  }
  return c.startsWith(`${p}/`) ? { matchedLength: p.length, exact: false } : null;
}

export function extractRepoSuffixes(rawPath) {
  const normalized = normalizeMatchPath(rawPath);
  if (!normalized) return [];
  const trimmed = normalized.path.replace(/\/+$/, '');
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length === 0) return [];
  const results = [parts[parts.length - 1]];
  if (parts.length >= 2) results.push(`${parts[parts.length - 2]}/${parts[parts.length - 1]}`);
  return results;
}

export function normalizeStageName(stage) {
  if (typeof stage !== 'string') return '';
  return stage.trim().toLowerCase().replace(/^wk4lt-workflow-/, '');
}

export function summarizeProject(project) {
  return {
    id: project.id,
    name: project.name,
    summary: project.summary || '',
    stack: project.profile?.stack || '',
    matchers: project.matchers,
  };
}

export function projectViewForStage(project, rawStage) {
  const stage = normalizeStageName(rawStage);
  const allCommands = Array.isArray(project.commands) ? project.commands : [];
  const commands = stage
    ? allCommands.filter(item => !item.stages?.length || item.stages.includes(stage))
    : allCommands;
  const stagesMap = project.stages ?? {};
  const docs = (project.docs ?? []).map(({ slug, title, summary }) => ({ slug, title, summary: summary || '' }));
  const result = {
    id: project.id,
    name: project.name,
    summary: project.summary || '',
    profile: project.profile,
    commands,
    docs,
  };
  if (stage) {
    result.stage = stage;
    result.stageGuidance = stagesMap[stage] || '';
    result.availableStages = Object.keys(stagesMap);
  } else {
    result.stages = stagesMap;
  }
  return result;
}

export function resolveProject(projects, query = {}) {
  const projectId = typeof query.projectId === 'string' ? query.projectId.trim() : '';
  let workspace = typeof query.workspace === 'string' ? query.workspace.trim() : '';
  let sshHost = typeof query.sshHost === 'string' ? query.sshHost.trim() : '';
  let remotePath = typeof query.remotePath === 'string' ? query.remotePath.trim() : '';
  const repoName = typeof query.repoName === 'string' ? query.repoName.trim() : '';
  const stage = typeof query.stage === 'string' ? query.stage.trim() : '';

  if (!remotePath && workspace) {
    const shorthand = parseRemoteShorthand(workspace);
    if (shorthand) {
      remotePath = shorthand.remotePath;
      if (!sshHost) sshHost = shorthand.sshHost;
    }
  } else if (remotePath && !sshHost) {
    const shorthand = parseRemoteShorthand(remotePath);
    if (shorthand) {
      remotePath = shorthand.remotePath;
      sshHost = shorthand.sshHost;
    }
  }

  if (projectId) {
    const exact = projects.find(project => project.id === projectId);
    if (!exact) {
      return {
        status: 'not_found',
        message: `No project found with id "${projectId}".`,
        availableCount: projects.length,
        candidates: projects.slice(0, 10).map(summarizeProject),
      };
    }
    return {
      status: 'matched',
      matchedBy: { kind: 'projectId', value: projectId },
      project: projectViewForStage(exact, stage),
    };
  }

  const normalizedQueryHost = normalizeHost(sshHost);
  const candidateRepos = new Set(
    [repoName, ...extractRepoSuffixes(remotePath), ...extractRepoSuffixes(workspace)]
      .map(item => item.trim().toLowerCase())
      .filter(Boolean),
  );

  const ranked = [];
  for (const project of projects) {
    let best = null;
    const consider = (score, matchedBy) => {
      if (!best || score > best.score) best = { score, matchedBy, project };
    };

    for (const rule of project.matchers?.remotePaths ?? []) {
      const ruleHost = normalizeHost(rule.host || '');
      if (ruleHost) {
        if (normalizedQueryHost && ruleHost === normalizedQueryHost && remotePath) {
          const hit = matchPathPrefix(remotePath, rule.pathPrefix);
          if (hit) {
            consider(20000 + hit.matchedLength + (hit.exact ? 1 : 0), {
              kind: 'remotePath+host',
              host: rule.host,
              pathPrefix: rule.pathPrefix,
            });
          }
        }
        continue;
      }
      if (remotePath) {
        const hit = matchPathPrefix(remotePath, rule.pathPrefix);
        if (hit) {
          consider(15000 + hit.matchedLength + (hit.exact ? 1 : 0), {
            kind: 'remotePath',
            pathPrefix: rule.pathPrefix,
          });
        }
      } else if (!normalizedQueryHost && workspace) {
        const hit = matchPathPrefix(workspace, rule.pathPrefix);
        if (hit) {
          consider(14000 + hit.matchedLength + (hit.exact ? 1 : 0), {
            kind: 'remotePath',
            pathPrefix: rule.pathPrefix,
          });
        }
      }
    }

    if (workspace) {
      for (const localPrefix of project.matchers?.localPaths ?? []) {
        const hit = matchPathPrefix(workspace, localPrefix);
        if (hit) {
          consider(15000 + hit.matchedLength + (hit.exact ? 1 : 0), {
            kind: 'localPath',
            pathPrefix: localPrefix,
          });
        }
      }
    }

    for (const configuredRepo of project.matchers?.repoNames ?? []) {
      const lower = configuredRepo.trim().toLowerCase();
      if (!lower) continue;
      if (candidateRepos.has(lower)) {
        consider(5000 + lower.length, { kind: 'repoName', value: configuredRepo });
      }
    }

    if (best) ranked.push(best);
  }

  if (ranked.length === 0) {
    return {
      status: 'not_found',
      message: 'No configured project matched this workspace.',
      availableCount: projects.length,
      candidates: projects.slice(0, 10).map(summarizeProject),
    };
  }

  ranked.sort((a, b) => b.score - a.score || a.project.id.localeCompare(b.project.id, 'en'));
  const topScore = ranked[0].score;
  const tied = ranked.filter(item => item.score === topScore);
  if (tied.length > 1) {
    return {
      status: 'ambiguous',
      message: 'Multiple projects matched equally; retry resolve_project with projectId.',
      candidates: tied.map(item => ({
        ...summarizeProject(item.project),
        matchedBy: item.matchedBy,
      })),
    };
  }

  return {
    status: 'matched',
    matchedBy: ranked[0].matchedBy,
    project: projectViewForStage(ranked[0].project, stage),
  };
}
