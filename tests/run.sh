#!/bin/sh
# Runs the PR Atlas test suites. Usage: sh tests/run.sh   (from the extension folder)
cd "$(dirname "$0")/.." || exit 1
node --test tests/*.test.js && python3 -I -B -W ignore tests/test_host.py && python3 -I -B -W ignore tests/test_ci.py
