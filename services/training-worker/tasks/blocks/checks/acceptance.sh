set -eu
result=$(echo 1 | ./app)
test "$result" = "1" || exit 1
result=$(echo 5 | ./app)
test "$result" = "2" || exit 1
result=$(echo 4294967295 | ./app)
test "$result" = "1073741824" || exit 1
