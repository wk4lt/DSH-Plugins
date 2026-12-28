set -eu
g++ -std=c++17 -O2 -Wall -Wextra logic.cpp main.cpp -o app
set -eu
result=$(echo 2 | ./app)
test "$result" = "4" || exit 1
result=$(echo 50 | ./app)
test "$result" = "100" || exit 1
