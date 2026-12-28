#include <cstdint>
uint32_t ticks(uint32_t n) { return n > UINT32_MAX/2 ? UINT32_MAX : n*2; }
