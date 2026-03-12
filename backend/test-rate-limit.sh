#!/bin/bash
echo "=== Rate Limiter Test: Sending 15 requests ==="
echo ""
for i in $(seq 1 15); do
  echo "--- Request #$i ---"
  curl -s http://localhost:3000/api/users/1 | python3 -m json.tool
  echo ""
done
echo "=== Done ==="
