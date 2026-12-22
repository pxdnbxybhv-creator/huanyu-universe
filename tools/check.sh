#!/bin/sh
# 严格语法检查：按 ES 模块解析（直接 node --check *.js 会漏报模块里的语法错误）
cd "$(dirname "$0")/.." || exit 1; bad=0
for f in $(git ls-files -co --exclude-standard 'js/*.js' sw.js 'tools/*.mjs'); do node --input-type=module --check < "$f" || { echo "✗ $f"; bad=1; }; done
for f in $(git ls-files -co --exclude-standard '*.json' manifest.webmanifest); do node -e 'JSON.parse(require("fs").readFileSync(process.argv[1]))' "$f" || { echo "✗ $f"; bad=1; }; done
[ $bad = 0 ] && echo "语法检查通过"; exit $bad
