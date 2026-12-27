import importlib.util
import unittest
from pathlib import Path

path = Path(__file__).resolve().parents[1] / 'mint-monitor@avv' / 'top_apps.py'
spec = importlib.util.spec_from_file_location('top_apps', path)
top = importlib.util.module_from_spec(spec)
spec.loader.exec_module(top)


class TopAppsTests(unittest.TestCase):
    def test_cpu_aggregates_children_and_ignores_reused_pids(self):
        previous = {
            10: top.Process('browser', 1, 100, 40, 100),
            11: top.Process('renderer', 10, 110, 30, 30),
            12: top.Process('editor', 1, 120, 10, 200),
        }
        current = {
            10: previous[10]._replace(cpu=50),
            11: previous[11]._replace(cpu=50),
            12: previous[12]._replace(start=500, cpu=90),
        }
        self.assertEqual(top.cpu_top(current, {10: 'Browser'}, previous, 100),
                         [{'name': 'Browser', 'value': 30}])

    def test_ram_top_is_limited_to_three_and_groups_by_app(self):
        table = {
            10: top.Process('browser', 1, 100, 0, 40),
            11: top.Process('renderer', 10, 110, 0, 30),
            12: top.Process('editor', 1, 120, 0, 55),
            13: top.Process('terminal', 1, 130, 0, 35),
            14: top.Process('viewer', 1, 140, 0, 20),
        }
        self.assertEqual(top.ram_top(table, {10: 'Browser'}), [
            {'name': 'Browser', 'value': 70},
            {'name': 'editor', 'value': 55},
            {'name': 'terminal', 'value': 35},
        ])

    def test_socket_counters_exclude_loopback_and_count_shared_socket_once(self):
        rows = '''0 0 192.0.2.1:1234 198.51.100.1:443 users:(("renderer",pid=11,fd=5),("browser",pid=10,fd=7)) ino:42 sk:3 bytes_sent:100 bytes_received:800
0 0 [::ffff:127.0.0.1]:1234 [::ffff:127.0.0.1]:443 users:(("browser",pid=10,fd=6)) ino:43 sk:4 bytes_sent:1000
0 0 192.0.2.1:5555 198.51.100.1:443 ino:44 sk:5 bytes_received:8000'''
        self.assertEqual(top.tcp_counters(rows), {42: ((10, 'browser'), (800, 100))})

    def test_disk_rate_uses_only_selected_channel_and_matching_process(self):
        table = {
            10: top.Process('writer', 1, 100, 0, 0),
            20: top.Process('reader', 1, 200, 0, 0),
        }
        before = {10: (100, (1000, 2000)), 20: (199, (0, 0))}
        after = {10: (100, (9000, 2500)), 20: (200, (10000, 10000))}
        self.assertEqual(top.io_top('disk', table, {}, before, after, [1], 2),
                         [{'name': 'writer', 'value': 250}])

    def test_process_name_can_contain_parentheses(self):
        fields = ['S'] + ['0'] * 21
        fields[1], fields[11], fields[12], fields[19], fields[20], fields[21] = ['1', '3', '4', '5', '10', '20']
        self.assertEqual(top.process_stat('123 (App (work)) ' + ' '.join(fields)),
                         top.Process('App (work)', 1, 5, 7, top.PAGE_SIZE * 20))


if __name__ == '__main__':
    unittest.main()
