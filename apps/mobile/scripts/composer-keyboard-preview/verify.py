import asyncio, json, logging, subprocess, sys
from pathlib import Path
from idb.grpc.client import Client
from idb.common.types import DomainSocketAddress, HIDPress, HIDKey, HIDDirection, HIDDelay
UDID = sys.argv[1]
container = Path(subprocess.check_output(['xcrun','simctl','get_app_container',UDID,'my.lucidity.keyboard-probe','data'], text=True).strip())
def result(): return json.loads((container/'Documents/result.json').read_text())
async def chord(client, modifier, key):
    await client.send_events([HIDPress(HIDKey(modifier), HIDDirection.DOWN), HIDPress(HIDKey(key), HIDDirection.DOWN), HIDPress(HIDKey(key), HIDDirection.UP), HIDPress(HIDKey(modifier), HIDDirection.UP)])
async def main():
    async with Client.build(DomainSocketAddress(path=f'/tmp/idb/{UDID}_companion.sock'), logging.getLogger()) as client:
        await asyncio.sleep(1)
        await client.text('abcd')
        await asyncio.sleep(.4)
        await chord(client, 225, 40) # Shift+Return at the end
        await asyncio.sleep(.5)
        print('Trailing newline:', result())
        assert result() == {'text':'abcd\n','submits':0,'steers':0}, result()
        await client.text('ef')
        await asyncio.sleep(.3)
        assert result()['text'] == 'abcd\nef', result()
        await chord(client, 227, 4) # select all
        await client.text('abcd')
        await asyncio.sleep(.3)
        await client.key(80) # left
        await asyncio.sleep(.2)
        await client.key(80)
        await asyncio.sleep(.2)
        await chord(client, 225, 40) # shift + return
        await asyncio.sleep(.5)
        print('Shift+Enter at cursor:', result())
        assert result() == {'text':'ab\ncd','submits':0,'steers':0}
        await chord(client, 225, 79) # select c
        await asyncio.sleep(.2)
        await chord(client, 225, 40)
        await asyncio.sleep(.5)
        assert result() == {'text':'ab\n\nd','submits':0,'steers':0}, result()
        await chord(client, 227, 40) # command + return
        await asyncio.sleep(.5)
        assert result() == {'text':'ab\n\nd','submits':0,'steers':1}, result()
        for shift in (225, 229):
            for enter in (40, 88):
                before = result()['text']
                await chord(client, shift, enter)
                await asyncio.sleep(.3)
                print('Key variant', shift, enter, result())
                assert result()['text'].count('\n') == before.count('\n') + 1, result()
                assert result()['submits'] == 0, result()
                beforeTyping = result()['text']
                await client.text('x')
                await asyncio.sleep(.2)
                assert len(result()['text']) == len(beforeTyping) + 1, result()
        await client.key(40)
        await asyncio.sleep(.5)
        assert result()['submits'] == 1 and result()['steers'] == 1, result()
        print('PASS: newline at caret, selection replacement, Cmd+Enter steer, Enter submit', result())
asyncio.run(main())
