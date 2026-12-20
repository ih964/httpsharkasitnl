import unittest
from unittest.mock import patch
import bridge
import operations as ops

class OperationTests(unittest.TestCase):
    def test_channel_status(self):
        social = dict(tiktok=dict(connected=True, native_connected=False, client_key='private'),
                      zernio=dict(connected=True), instagram=dict(username='name', connected=True),
                      accounts={'youtube': [{'connected': True}]})
        self.assertEqual(bridge.channel_status(social), {
            'instagram': True, 'youtube': False, 'facebook': False,
            'tiktok': False, 'zernio': True,
        })
        social['tiktok']['native_connected'] = True
        self.assertTrue(bridge.channel_status(social)['tiktok'])
        self.assertFalse(any(bridge.channel_status({}).values()))

    def test_manual(self):
        for url in ('http://youtube.com/watch','https://youtube.com.example.org/video','https://youtube.com@foo.org/example','https://instagram.com/reel/123'):
            with self.assertRaises(ValueError):
                ops.manual_args('youtube',dict(permalink=url))
        self.assertEqual('https://youtu.be/example',ops.manual_args('youtube',dict(permalink='https://youtu.be/example#t'))['permalink'])

    def test_duplicate(self):
        with patch.object(ops,'intake') as ingest:
            with self.assertRaises(ValueError):
                bridge.execute(dict(action='intake',args=dict(selection='a')))
            ingest.assert_not_called()

    def test_measurements(self):
        e=dict(edl=dict(segments=[{'in':0,'out':2}],text=[dict(text='OK',t0=0,t1=2)]),
               preview=dict(outputs={'x':dict(measured=dict(size=256,ratio='9:16',duration=2))}))
        self.assertEqual([],ops.quality(e))
        e['edl']['text'][0]['t1']=3
        self.assertIn('Controleer tekst en timing',ops.quality(e))

    def test_retry(self):
        modes={'a':dict(mode='auto')}
        task=dict(id='x',kind='render_one',status='fout',error='Timeout')
        state=dict(temperature=48,guard=dict(ai=True),free=30,campaigns=[dict(id='a',confirmed=True,tasks=[task],dest=dict(chosen=True),next=dict(key='stop'),exports=[])])
        with patch.object(bridge,'config',return_value=modes),patch.object(bridge,'persist'),patch.object(bridge,'execute') as execute:
            bridge.automate(state)
            bridge.automate(state)
            execute.assert_called_once_with(dict(action='opnieuw_mislukt',args=dict(cid='a',id='x')))
        self.assertFalse(ops.retryable(dict(task,kind='publish')))

    def test_post(self):
        x=ops.post_info(dict(id='p',status='ok',platform='youtube',metric=dict(views=30,valid_views=25),submission=dict(status='open')))
        self.assertEqual((30,25,'open'),(x['views'],x['valid_views'],x['submitted']))
