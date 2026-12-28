set -eu
result=$(echo 2147483648 | ./app)
test "$result" = "4294967295" || exit 1
result=$(echo 4294967295 | ./app)
test "$result" = "4294967295" || exit 1
