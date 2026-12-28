#include <cstdint>
#include <iostream>
uint32_t clamp(uint32_t);
int main(){uint32_t n; if(!(std::cin>>n))return 2; std::cout<<clamp(n);}
