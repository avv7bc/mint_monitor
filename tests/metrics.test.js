'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function load(name, exports, context = {}) {
    const source = fs.readFileSync(path.join(__dirname, '../mint-monitor@avv', name + '.js'), 'utf8');
    return vm.runInNewContext(source + '\n;({' + exports.join(',') + '})', context);
}

const metrics = load('metrics', ['parseCpu', 'cpuLoad', 'cpuCoreLoads', 'parseMemory', 'parseNetwork',
    'parseDisks', 'selectDevices', 'rates', 'plotMaximum', 'activityColor', 'previewAlertState']);
const temperature = load('temperature', ['hottest'], { imports: { gi: {}, byteArray: {} } });

test('CPU usage uses counter differences and excludes guest time already included in user time', () => {
    const before = metrics.parseCpu('cpu 100 0 20 100 10 5 5 0 10 0').get('cpu');
    const after = metrics.parseCpu('cpu 130 0 20 160 20 5 5 0 40 0').get('cpu');
    assert.ok(Math.abs(metrics.cpuLoad(before, after) - 30) < 1e-10);
    assert.equal(metrics.cpuLoad(after, before), null);
});

test('logical CPU loads use independent deltas and leave new cores without an initial value', () => {
    const before = metrics.parseCpu('cpu 50 0 0 150\ncpu0 10 0 0 90\ncpu1 40 0 0 60\ncpu7 0 0 0 10');
    const after = metrics.parseCpu('cpu 115 0 0 285\ncpu0 25 0 0 175\ncpu1 90 0 0 110\ncpu4 0 0 0 10');
    const loads = metrics.cpuCoreLoads(before, after);
    assert.deepEqual(Array.from(loads.keys()), [0, 1, 4]);
    assert.ok(Math.abs(loads.get(0) - 15) < 1e-10);
    assert.equal(loads.get(1), 50);
    assert.equal(loads.get(4), null);
    assert.equal(loads.has(7), false);
    assert.equal(metrics.cpuCoreLoads(null, after).get(0), null);
});

test('memory usage treats reclaimable memory as available', () => {
    const data = metrics.parseMemory('MemTotal: 1000 kB\nMemFree: 20 kB\nMemAvailable: 400 kB');
    assert.equal(data.used, 600 * 1024);
    assert.equal(data.available, 400 * 1024);
    assert.equal(metrics.parseMemory(''), null);
});

test('network rates use bytes over actual elapsed time and discard reset counters', () => {
    const net = (rx, tx) => metrics.parseNetwork('enp0s1: ' + rx + ' 0 0 0 0 0 0 0 ' + tx + ' 0');
    assert.deepEqual(Array.from(metrics.rates(net(100, 20), net(150, 25), 0.5)), [100, 10]);
    assert.equal(metrics.rates(net(150, 25), net(100, 25), 0.5), null);
    assert.equal(metrics.rates(new Map(), net(100, 20), 1), null);
});

test('disk throughput converts kernel sectors into bytes', () => {
    const disk = (read, write) =>
        metrics.parseDisks('259 0 nvme0n1 1 0 ' + read + ' 0 1 0 ' + write + ' 0 0 0 0');
    assert.deepEqual(Array.from(metrics.rates(disk(1, 2), disk(5, 12), 1)), [2048, 5120]);
});

test('temperature readings accept zero, ignore malformed values and choose the hottest sensor', () => {
    const sensors = ['CPU 0', 'CPU 1', 'CPU 2'].map(label => ({ label }));
    const result = temperature.hottest(sensors, ['0', '73000\n', 'no sensor']);
    assert.equal(result.value, 73);
    assert.equal(result.label, 'CPU 1');
    assert.equal(temperature.hottest(sensors, ['0']).value, 0);
    assert.equal(temperature.hottest(sensors, ['', '999999', 'NaN']), null);
});

test('auto-scaled graphs follow the peak of their own series', () => {
    assert.equal(metrics.plotMaximum([{ value: null }, { value: 1000 }, { value: 2100 }]), 5000);
    assert.equal(metrics.plotMaximum([{ value: 120 }]), 200);
    assert.equal(metrics.plotMaximum([{ value: 82 }], 100), 100);
});

test('paired charts share a scale across visible directions', () => {
    const samples = [{ value: [120, 3100] }, { value: null }, { value: [170, 1400] }];
    assert.equal(metrics.plotMaximum(samples, undefined, [0, 1]), 5000);
    assert.equal(metrics.plotMaximum(samples, undefined, [0]), 200);
    assert.equal(metrics.plotMaximum(samples, undefined, [1]), 5000);
});

test('activity colors use a continuous green-yellow-red scale for temperature', () => {
    const color = value => Array.from(metrics.activityColor(value, 90, true));
    assert.deepEqual(color(30), [101, 227, 178]);
    assert.deepEqual(color(55), [101, 227, 178]);
    assert.deepEqual(color(70), [244, 214, 106]);
    assert.deepEqual(color(80), [250, 167, 108]);
    assert.deepEqual(color(90), [255, 119, 110]);
    assert.deepEqual(color(110), [255, 119, 110]);
    assert.equal(metrics.activityColor(null, 90, true), null);
});

test('activity colors use the configured red threshold for load and throughput', () => {
    const color = (value, threshold) => Array.from(metrics.activityColor(value, threshold));
    assert.deepEqual(color(0, 90), [101, 227, 178]);
    assert.deepEqual(color(72, 90), [244, 214, 106]);
    assert.deepEqual(color(90, 90), [255, 119, 110]);
    assert.deepEqual(color(80000000, 100000000), [244, 214, 106]);
    assert.deepEqual(color(80000000, 50000000), [255, 119, 110]);
    assert.equal(metrics.activityColor(NaN, 90), null);
});

test('device discovery caches detected devices until they disappear', async () => {
    const cache = new Map();
    const requests = [];
    const select = async (devices, requested = new Set()) => {
        const selected = await metrics.selectDevices(devices, requested, cache, async name => {
            requests.push(name);
            return name !== 'loop0';
        });
        return Array.from(selected, ([name, counters]) => [name, counters]);
    };

    assert.deepEqual(await select(new Map([['nvme0n1', 10], ['loop0', 20]])), [['nvme0n1', 10]]);
    assert.deepEqual(await select(new Map([['nvme0n1', 30], ['loop0', 40]])), [['nvme0n1', 30]]);
    assert.deepEqual(requests, ['nvme0n1', 'loop0']);
    await select(new Map([['loop0', 50]]));
    assert.deepEqual(await select(new Map([['nvme0n1', 60], ['loop0', 70]])), [['nvme0n1', 60]]);
    assert.deepEqual(requests, ['nvme0n1', 'loop0', 'nvme0n1']);
    assert.deepEqual(await select(new Map([['loop0', 80]]), new Set(['loop0'])), [['loop0', 80]]);
    assert.equal(requests.length, 3);
});

test('preview alerts start only above configured thresholds', () => {
    assert.equal(metrics.previewAlertState(null, 90, 90, 100), null);
    assert.equal(metrics.previewAlertState(null, 100, 0, 100), null);
    assert.equal(metrics.previewAlertState(null, null, 90, 100), null);
    const first = metrics.previewAlertState(null, 91, 90, 100);
    assert.equal(first.since, 100);
    assert.equal(metrics.previewAlertState(first, 93, 90, 103), first);
    assert.equal(metrics.previewAlertState(first, 89, 90, 104), null);
});

test('an open preview waits for five continuous seconds at or below threshold', () => {
    const shown = { since: 100, shown: true, recoverySince: null };
    assert.equal(metrics.previewAlertState(shown, 95, 90, 150), shown);
    const recovering = metrics.previewAlertState(shown, 80, 90, 151);
    assert.equal(recovering.recoverySince, 151);
    assert.ok(metrics.previewAlertState(recovering, 90, 90, 155.999));
    assert.equal(metrics.previewAlertState(recovering, 89, 90, 156), null);
});

test('a rebound or a missing measurement restarts the five-second recovery', () => {
    const recovering = { since: 100, shown: true, recoverySince: 151 };
    for (const value of [91, null]) {
        const interrupted = metrics.previewAlertState(recovering, value, 90, 155);
        assert.equal(interrupted.recoverySince, null);
        const restarted = metrics.previewAlertState(interrupted, 80, 90, 156);
        assert.equal(restarted.recoverySince, 156);
        assert.ok(metrics.previewAlertState(restarted, 80, 90, 160));
        assert.equal(metrics.previewAlertState(restarted, 80, 90, 161), null);
    }
});
