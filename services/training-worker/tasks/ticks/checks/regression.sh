set -eu
result=$(echo 2 | ./app)
test "$result" = "4" || exit 1
result=$(echo 50 | ./app)
test "$result" = "100" || exit 1
