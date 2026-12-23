follow() {
  for k in 1 2 3 4; do bun test test/daemon/daemon.integration.test.ts -t "bake logs -f" --rerun-each=30 > "f-$1-$k.txt" 2>&1 & done; wait
  echo "FOLLOW $1 pass=$(cat f-$1-*.txt | grep -oE '^ +[0-9]+ pass' | awk '{s+=$1} END {print s}') fail=$(cat f-$1-*.txt | grep -oE '^ +[0-9]+ fail' | awk '{s+=$1} END {print s}')"
  rm -f f-$1-*.txt
}
suite() {
  for r in 1 2 3 4 5 6 7 8 9 10; do
    for k in a b; do bun test --parallel=4 > "out-$r$k.txt" 2>&1 & done; wait
  done
  echo "SUITE runs=$(ls out-*.txt | wc -l) failedRuns=$(grep -LE '^ +0 fail' out-*.txt | wc -l)"
  grep -hE '^\(fail\)' out-*.txt | sed 's/ \[.*//' | sort | uniq -c | sed "s/^/FAILS /"
  grep -hE '^(error|E[A-Z]+:)' out-*.txt | sort | uniq -c | sed "s/^/ERR /"
  rm -f out-*.txt
}
cp temp-before/control.ts.txt src/daemon/control.ts; cp temp-before/main.ts.txt src/cli/main.ts
follow before
git checkout -q -- src
follow after
suite
exit 0
