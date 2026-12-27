'use strict';

const { Gio } = imports.gi;
const ByteArray = imports.byteArray;

function entries(directory, pattern) {
    try {
        const enumerator = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        const names = [];
        try {
            for (let info; (info = enumerator.next_file(null));) {
                if (pattern.test(info.get_name()))
                    names.push(info.get_name());
            }
        } finally {
            enumerator.close(null);
        }
        return names.sort();
    } catch (_) {
        return [];
    }
}

function read(directory, name) {
    try {
        const [, bytes] = directory.get_child(name).load_contents(null);
        return ByteArray.toString(bytes).trim();
    } catch (_) {
        return '';
    }
}

function findSensors() {
    const hwmon = Gio.File.new_for_path('/sys/class/hwmon');
    const sensors = [];
    for (const entry of entries(hwmon, /^hwmon\d+$/)) {
        const directory = hwmon.get_child(entry);
        const driver = read(directory, 'name');
        if (!/^(coretemp|k10temp|zenpower|k8temp|cpu[_-]?thermal|soc[_-]?thermal)$/i.test(driver))
            continue;

        for (const name of entries(directory, /^temp\d+_input$/)) {
            const label = read(directory, name.replace('_input', '_label'));
            const priority = /^Package|^Tdie$/i.test(label) ? 2 : /^Tctl$/i.test(label) ? 1 : 0;
            sensors.push({ file: directory.get_child(name), label: label || driver, priority });
        }
    }

    if (sensors.length) {
        const priority = Math.max(...sensors.map(sensor => sensor.priority));
        return sensors.filter(sensor => sensor.priority === priority);
    }

    const thermal = Gio.File.new_for_path('/sys/class/thermal');
    for (const entry of entries(thermal, /^thermal_zone\d+$/)) {
        const directory = thermal.get_child(entry);
        const label = read(directory, 'type');
        if (/^(x86_pkg_temp|cpu([_-]\d+)?([_-](thermal|therm))?|soc[_-]thermal)$/i.test(label))
            sensors.push({ file: directory.get_child('temp'), label });
    }
    return sensors;
}

function hottest(sensors, readings) {
    let result = null;
    readings.forEach((text, index) => {
        if (!/^-?\d+$/.test(text.trim()))
            return;
        const value = Number(text) / 1000;
        if (value >= -50 && value <= 150 && (!result || value > result.value))
            result = { value, label: sensors[index].label };
    });
    return result;
}
