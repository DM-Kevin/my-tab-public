"""用 Linux /proc 样本验证探针的实际采样逻辑，不读取本机或线上服务器数据。"""
import importlib.util
from pathlib import Path
import pytest
spec=importlib.util.spec_from_file_location('probe',Path(__file__).parents[1]/'agent/probe.py')
probe=importlib.util.module_from_spec(spec);spec.loader.exec_module(probe)

@pytest.fixture
def proc(tmp_path):
    (tmp_path/'net').mkdir()
    (tmp_path/'stat').write_text('cpu  120 0 30 850 0 0 0 0\n')
    (tmp_path/'meminfo').write_text('MemTotal: 1000 kB\nMemAvailable: 400 kB\nMemFree: 50 kB\n')
    (tmp_path/'uptime').write_text('12345.50 777.00\n')
    (tmp_path/'net/route').write_text('Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\neth0 00000000 0100000A 0003 0 0 100 00000000 0 0 0\ndocker0 000000AC 00000000 0001 0 0 0 0000FFFF 0 0 0\n')
    (tmp_path/'net/dev').write_text('Inter-| Receive | Transmit\n face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n lo: 9999 0 0 0 0 0 0 0 9999 0 0 0 0 0 0 0\n eth0: 1000 0 0 0 0 0 0 0 2000 0 0 0 0 0 0 0\n docker0: 800 0 0 0 0 0 0 0 1600 0 0 0 0 0 0 0\n')
    return tmp_path


def test_default_route_only_and_proc_units(proc):
    metrics,ticks=probe.sample((900,800),proc_root=proc)
    assert metrics['cpu']==50
    assert metrics['memoryUsed']==600*1024
    assert metrics['memoryTotal']==1000*1024
    assert metrics['uptime']==12345.5
    assert metrics['rxBytes']==1000 and metrics['txBytes']==2000
    assert metrics['networkScope']=='eth0' and metrics['schemaVersion']==1
    assert ticks==(1000,850)


def test_selected_network_interfaces_and_missing_route(proc):
    metrics,_=probe.sample((900,800),interfaces=['docker0','eth0'],proc_root=proc)
    assert metrics['rxBytes']==1800 and metrics['networkScope']=='docker0,eth0'
    (proc/'net/route').unlink()
    metrics,_=probe.sample((900,800),proc_root=proc)
    assert 'rxBytes' not in metrics and 'txBytes' not in metrics
    with pytest.raises(ValueError):probe.sample((900,800),interfaces=['does-not-exist'],proc_root=proc)


def test_ipv6_default_route(proc):
    (proc/'net/route').unlink()
    (proc/'net/ipv6_route').write_text('00000000000000000000000000000000 00 00000000000000000000000000000000 00 fe800000000000000000000000000001 00000400 00000000 00000000 00000003 eth0\n')
    metrics,_=probe.sample((900,800),proc_root=proc)
    assert metrics['networkScope']=='eth0'


def test_probe_defaults_to_hourly_report_with_immediate_first_sample(monkeypatch, tmp_path, proc):
    import json

    config = tmp_path / 'config.json'
    config.write_text(json.dumps(dict(url='http://127.0.0.1', id='test', token='test')))
    config.chmod(0o600)
    ticks = iter([(1000, 850), (1100, 910)])
    monkeypatch.setattr(probe.sys, 'argv', ['probe.py', str(config)])
    monkeypatch.setattr(probe, 'cpu_ticks', lambda *args: next(ticks))
    real_sample = probe.sample
    monkeypatch.setattr(probe, 'sample', lambda previous, interfaces: real_sample(previous, interfaces, proc))
    monkeypatch.setattr(probe.time, 'monotonic', lambda: 100)
    sleeps, reports = [], []

    class StopProbe(Exception):
        pass

    def sleep(seconds):
        sleeps.append(seconds)
        if len(sleeps) == 2:
            raise StopProbe

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def read(self, size):
            return b'{}'

    class Opener:
        def open(self, request, timeout):
            reports.append(json.loads(request.data))
            return Response()

    monkeypatch.setattr(probe.time, 'sleep', sleep)
    monkeypatch.setattr(probe.urllib.request, 'build_opener', lambda *args: Opener())
    with pytest.raises(StopProbe):
        probe.main()
    assert sleeps == [1, 3600]
    assert len(reports) == 1 and reports[0]['cpu'] == 40
