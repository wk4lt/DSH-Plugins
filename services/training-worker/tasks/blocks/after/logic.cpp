#include <cstdint>
uint32_t blocks(uint32_t n) { return n / 4 + (n % 4 != 0); }
