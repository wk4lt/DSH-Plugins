修改 logic.cpp 中的 ticks 函数。定时器频率从 n 转为 2*n。溢出时饱和到 UINT32_MAX。保留签名和既有行为。执行 bash public.sh 验证。
