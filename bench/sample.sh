#!/bin/bash
# Writes the processor time of every app in the simulator, four times a second.
while true; do
    now=$(python3 -c 'import time; print(int(time.time() * 1000))')
    ps -axo pid=,cputime=,comm= | grep '/Containers/Bundle/Application/' | sed "s|^|$now |"
    sleep 0.25
done
