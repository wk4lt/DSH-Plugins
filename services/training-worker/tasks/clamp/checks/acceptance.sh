set -eu
result=$(echo 100 | ./app)
test "$result" = "100" || exit 1
result=$(echo 101 | ./app)
test "$result" = "100" || exit 1
result=$(echo 200 | ./app)
test "$result" = "100" || exit 1
