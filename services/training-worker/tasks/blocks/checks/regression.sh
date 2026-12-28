set -eu
result=$(echo 0 | ./app)
test "$result" = "0" || exit 1
result=$(echo 8 | ./app)
test "$result" = "2" || exit 1
