"""只读服务回归：python -B tools/script_roundtrip.py --port 8787 --check-echo

--check-echo 仅用于可信的本地回声源码副本；运行其语法解析函数，不启动桌面端。
脚本不写入工程，不依赖第三方 Python 包。服务须已启动。
"""
import argparse
import ast
import json
from pathlib import Path
import runpy
from urllib.request import Request, urlopen


def check_echo(text):
    core = Path(__file__).resolve().parents[1] / '回声工坊源码参考' / 'core'
    namespace = runpy.run_path(str(core / 'Regexs.py'))
    namespace.update(ParserError=Exception, WarningPrint=Exception)
    source = (core / 'ScriptParser.py').read_text('utf-8-sig')
    # 原版 move 委托 MediaDef 解码数值、网格和位置表达式。只加载纯解析方法，
    # 不创建图形、声音、项目或媒体实例，也不运行参考程序的入口。
    namespace.update(SyntaxsError=Exception)
    source_ast = ast.parse(source)
    methods = {
        'MediaDef': {'value_parser', 'list_parser', 'subscript_parser', 'instance_parser',
                     'list_export', 'value_export', 'instance_export'},
        'RplGenLog': {'parser', 'charactor_parser', 'sound_parser', 'method_parser',
                      'bubble_parser', 'move_export'},
    }
    for name, names in methods.items():
        cls = next(node for node in source_ast.body
                   if isinstance(node, ast.ClassDef) and node.name == name)
        cls.bases = []
        cls.body = [node for node in cls.body if isinstance(node, ast.FunctionDef) and node.name in names]
        exec(compile(ast.Module(body=[cls], type_ignores=[]), 'ScriptParser.py', 'exec'), namespace)
    sections = namespace['RplGenLog']().parser(text, allowed_exception=True)
    bad = [key for key, section in sections.items() if section['type'] == 'exception']
    print('回声原版解析函数：区段', len(sections), '异常', len(bad))
    assert not bad, bad
    return sections


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--port', type=int, default=8787)
    args.add_argument('--check-echo', action='store_true')
    opts = args.parse_args()
    if not __debug__:
        raise RuntimeError('本测试需要断言，请不要使用 python -O')

    def api(name, **payload):
        data = json.dumps(payload, ensure_ascii=False).encode() if payload else None
        url = f'http://127.0.0.1:{opts.port}/api/{name}'
        request = Request(url, data=data, headers={'Content-Type': 'application/json'})
        with urlopen(request, timeout=25) as response:
            result = json.load(response)
        assert result.get('ok'), result
        return result

    catalog = api('perf/catalog')
    doc = api('sample')['doc']
    lines = []
    for effect in catalog['effects']:
        params = {field['key']: str(field['default'])
                  for field in effect['macroParams'] + effect['params']
                  if field.get('default') not in (None, '')}
        if effect['tag'] == 'title':
            params['text'] = '测试'
        if effect['tag'] == 'video':
            params['src'] = 'op.mp4'
        if effect['tag'] == 'layer':
            params['src'] = 'clip.png'
        if effect['id'] == 'fx.mask':
            params.pop('target', None)
        if effect['id'] == 'flow.at':
            params['at'] = '30'
        rendered = api('perf/render', id=effect['id'], params=params)
        assert rendered['parsed']['id'] == effect['id'], effect['id']
        lines.append(rendered['line'])
    parsed = api('perf/parse', lines=lines)['items']
    assert [item['id'] for item in parsed] == [effect['id'] for effect in catalog['effects']]
    print('可生成并解析的效果', len(parsed), '内置组合', len(catalog['commands']))
    for command in catalog['commands']:
        lines.extend(command['lines'])
    lines.extend(['# [摸工坊扩展] 作者原注', '  # [摸工坊原注] 作者原注', '  <fx:fx.flash>:time=(0,24)  ',
                  '[KP]:文字  ', '@say KP:内容', '<set:flag_01>:1', '# mw-track:2 mute=1 lock=0',
                  '# mw-pos:8 dist=near pos=cright', '', ''])
    doc['rgl'] += '\n\n' + '\n'.join(lines)
    for fmt in ('rgl', 'rgl-echo'):
        out = api('export', doc=doc, format=fmt, compat=False)
        data = out['content']
        back = api('import', kind='echo', rgl=data, media='', chars='')
        print(fmt, out['filename'], '注释', out.get('commented', 0), '还原', back['restored'],
              '原稿字符', len(doc['rgl']), '导回字符', len(back['rgl']))
        assert back['rgl'] == doc['rgl'], '导回文本不同'
        assert ('\n<set:flag_01>:1\n' in data) == (fmt == 'rgl')
        assert '\n[KP]:文字  \n' in data
        assert out.get('commented', 0) == back['restored']
        if fmt == 'rgl-echo' and opts.check_echo:
            check_echo(data)


if __name__ == '__main__':
    main()
