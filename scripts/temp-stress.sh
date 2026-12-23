rotate() { for i in 1 2 3; do bun scripts/temp-rotate.ts "$1"; done; }
suite() {
  for r in 1 2 3 4 5 6 7 8; do
    for k in a b; do bun test --parallel=4 > "out-$1-$r$k.txt" 2>&1 & done; wait
  done
  echo "SUITE $1 runs=$(ls out-$1-*.txt | wc -l) failedRuns=$(grep -LE '^ +0 fail' out-$1-*.txt | wc -l)"
  grep -hE '^\(fail\)' out-$1-*.txt | sed 's/ \[.*//' | sort | uniq -c | sed "s/^/FAILS $1 /"
  grep -hE '(EBUSY|ENOENT|EPERM|EACCES|timed out)' out-$1-*.txt | sed -E 's/overbake-([a-z-]*)-[A-Za-z0-9]{6}/overbake-\1-X/g' | grep -v '^[0-9]* |' | sort | uniq -c | sort -rn | head -12 | sed "s/^/ERR $1 /"
  rm -f out-$1-*.txt
}
swap() { cp temp-before/rotate.ts.txt src/daemon/rotate.ts; cp temp-before/control.ts.txt src/daemon/control.ts; cp temp-before/sandbox.ts.txt test/support/sandbox.ts; }
swap; rotate before; suite before
git checkout -q -- src test
rotate after; suite after
exit 0
