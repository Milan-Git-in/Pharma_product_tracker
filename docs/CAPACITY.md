# Capacity setup

Production PostgreSQL settings are sized to the stated 16-core/64-GB/NVMe target: 16 GB shared buffers, 48 GB effective cache, 100 max connections, and 8 GB max WAL. Development uses 768 MB shared buffers and 50 max connections.

No application load test, database benchmark, latency measurement, or target-server validation has been run. Throughput, storage growth, and production memory headroom remain unverified. `work_mem` is per operation, not a fixed per-connection allocation. Revisit these settings after representative measurements on the client server.
