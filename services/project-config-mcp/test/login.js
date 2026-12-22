import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
export const fixturePassword = randomBytes(18).toString('base64url')
export async function login(app, password = fixturePassword) {
  const r = await fetch(app.url + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password }),
  })
  assert.equal(r.status, 200)
  await r.json()
  return r.headers.get('set-cookie').split(';')[0]
}
