# Capacity setup

Production PostgreSQL settings are sized to the stated 16-core/64-GB/NVMe target: 16 GB shared buffers, 48 GB effective cache, 100 max connections, and 8 GB max WAL. Development uses 768 MB shared buffers and 50 max connections.

The ACID harness was run on the developer's Windows laptop using Docker Desktop and the local PostgreSQL container. In its synthetic two-concurrent-transaction test (100 updates against one test account), the recorded sample was:

| Isolation | Throughput | p95 transaction latency | Retries |
| --- | ---: | ---: | ---: |
| READ COMMITTED | 393.5 ops/s | 6.8 ms | 0 / 100 |
| SERIALIZABLE | 88.6 ops/s | 32.3 ms | 50 / 100 |

This is a single local contention-test result, not application throughput or a capacity test. It must not be extrapolated to the 640 or 1,500 req/s targets. No representative application load test, storage-growth measurement, or target-server validation has been run. Production throughput and memory headroom remain unverified. `work_mem` is per operation, not a fixed per-connection allocation. Revisit these settings after representative measurements on the client server.
