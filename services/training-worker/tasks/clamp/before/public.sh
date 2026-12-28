set -eu
g++ -std=c++17 -O2 -Wall -Wextra logic.cpp main.cpp -o app
set -eu
result=$(echo 0 | ./app)
test "$result" = "0" || exit 1
result=$(echo 60 | ./app)
test "$result" = "60" || exit 1
