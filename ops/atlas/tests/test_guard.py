from unittest.mock import patch,Mock
from tempfile import TemporaryDirectory
from pathlib import Path
import unittest
from app import atlas_guard as g,ollama_adapter as adapter

class GuardTests(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(g,'STATE',Path(tmp.name)/'state'))

    def test_hot(self):
        assert g.evaluate(69,10,7,0)['ai']
        assert not g.evaluate(70,10,7,1)['ai']
        assert not g.evaluate(78,10,7,2)['pause']
        assert not g.evaluate(94.9,10,7,2)['pause']
        assert g.evaluate(95,10,7,3)['pause']
        assert g.evaluate(60,10,7,4)['pause']
        assert g.evaluate(62,10,7,63)['pause']
        assert g.evaluate(61,10,7,64)['pause']
        assert g.evaluate(61,10,7,123)['pause']
        assert g.evaluate(61,10,7,124)['ai']

    def test_low(self):
        assert not g.evaluate(40,8,7,0)['ai']
        assert g.evaluate(40,1.9,7,1)['pause']
        assert g.evaluate(40,10,5.9,2)['pause']
        assert g.evaluate(None,10,7,3)['pause']

    def test_interrupt(self):
        import time
        with patch.object(g,'sample',side_effect=[dict(ai=True),dict(pause=True)]),patch('http.client.HTTPConnection') as conn:
            c=conn.return_value
            def wait():
                time.sleep(1.3)
                raise OSError()
            c.getresponse.side_effect=wait
            with self.assertRaisesRegex(adapter.OllamaError,'systeembewaking'):
                adapter._guarded_generate(b'{}',3)
            c.sock.shutdown.assert_called_once()
