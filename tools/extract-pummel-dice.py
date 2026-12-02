"""Export the DiceGraphic prefab from the same Unity build as the board maps."""

import argparse
import json
from pathlib import Path
import struct

import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler


def extract_mesh(obj):
    mesh = MeshHandler(obj.read())
    mesh.process()

    def convert(values):
        # Dice_Diamond and the number group both have an X rotation of -90°.
        # Mirror Unity's X axis, as in the exported board and character assets.
        x, y, z = np.asarray(values).T
        return np.column_stack((-x, z, -y)).round(6).flatten().tolist()

    return {
        'positions': convert(mesh.m_Vertices),
        'normals': convert(mesh.m_Normals),
        'indices': np.asarray(mesh.get_triangles()[0])[:, [0, 2, 1]].flatten().tolist(),
    }


def extract_result_style(objects, output):
    # GameManagerObj starts with an array of WorldTextData. The first entry is DiceRoll.
    raw = objects[10632].get_raw_data()
    offset = 40
    curves = {}
    for name in ('alpha', 'height', 'scale'):
        count, = struct.unpack_from('<i', raw, offset)
        offset += 4
        curves[name] = [struct.unpack_from('<4f', raw, offset + 16 * index) for index in range(count)]
        offset += 16 * count + 12
    font_size, rise = struct.unpack_from('<if', raw, offset + 16)
    kind, outline, _ = struct.unpack_from('<iff', raw, offset + 64)
    assert kind == 1  # WorldTextType.DiceRoll
    assert struct.pack('<iq', 0, 949) in objects[10862].get_raw_data()
    font = objects[949].read()
    assert font.m_Name == 'ChaparralPro-Bold'
    (output / 'dice-result.otf').write_bytes(bytes(font.m_FontData))
    _, reference_height = struct.unpack_from('<2f', objects[11899].get_raw_data(), 44)
    assert reference_height == 1080
    return {**curves, 'fontSize': font_size, 'rise': rise, 'outline': outline, 'referenceHeight': reference_height}


def extract_confetti(objects):
    prefab = objects[1566]
    assert prefab.peek_name() == 'DiceDestroyEffect'
    data = objects[8215].read_typetree()
    initial = data['InitialModule']
    gradient = initial['startColor']['maxGradient']

    def limits(curve):
        return sorted([curve['minScalar'], curve['scalar']])

    return {
        'count': int(data['EmissionModule']['m_Bursts'][0]['countCurve']['scalar']),
        'radius': data['ShapeModule']['radius']['value'],
        'gravity': initial['gravityModifier']['scalar'],
        'speed': limits(initial['startSpeed']),
        'size': limits(initial['startSize']),
        'life': limits(initial['startLifetime']),
        'spin': limits(data['RotationModule']['curve']),
        'colors': [
            [gradient[f'ctime{i}'] / 65535, *[gradient[f'key{i}'][c] for c in 'rgb']]
            for i in range(gradient['m_NumColorKeys'])
        ],
    }


def extract_sounds(data, output):
    shared = {obj.path_id: obj for obj in UnityPy.load(str(data / 'sharedassets0.assets')).objects}
    clips = [
        (236, 'ConfettiPop_01_CC0_Rudmer_Rotteveel', 'dice-pop.wav'),
        (242, 'Jump_01_Pond5', 'dice-jump-1.wav'),
        (279, 'Jump_02_Pond5', 'dice-jump-2.wav'),
    ]
    for path_id, source, filename in clips:
        clip = shared[path_id].read()
        assert clip.m_Name == source
        (output / filename).write_bytes(clip.samples[source + '.wav'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('project', type=Path)
    args = parser.parse_args()
    objects = {obj.path_id: obj for obj in UnityPy.load(str(args.data / 'resources.assets')).objects}
    media = args.project / 'public/assets/props/pummel-dice'
    media.mkdir(parents=True, exist_ok=True)

    prefab = objects[10891].read(check_read=False)
    assert prefab.m_GameObject.deref().peek_name() == 'DiceGraphic'
    raw = objects[10891].get_raw_data()
    assert struct.unpack_from('<i', raw, 52)[0] == 2  # hover curve key count
    interval, = struct.unpack_from('<f', raw, 32)
    height, = struct.unpack_from('<f', raw, 48)
    hover_keys = [struct.unpack_from('<4f', raw, offset) for offset in (56, 72)]
    hover_time, rotation = struct.unpack_from('<2f', raw, 100)
    face_scale = objects[6702].read().m_LocalScale.x
    digits = [508, 506, 503, 501, 498, 495, 492, 487, 480]
    assert all(objects[path_id].peek_name() == f'Num{index}' for index, path_id in enumerate(digits))

    spawn = objects[651].read_typetree()
    assert spawn['m_Name'] == 'DiceSpawn'
    stream = spawn['m_MuscleClip']['m_Clip']['data']['m_StreamedClip']
    curves = struct.pack(f'<{len(stream["data"])}I', *stream['data'])
    offset = 0
    scale_keys = [[], [], []]
    while offset < len(curves):
        time, count = struct.unpack_from('<fi', curves, offset)
        offset += 8
        for index in range(count):
            channel, *coefficients = struct.unpack_from('<i4f', curves, offset + index * 20)
            if time >= 0:
                scale_keys[channel].append([time, *coefficients])
        offset += count * 20
    assert all(len(keys) == 3 for keys in scale_keys)
    colors = []
    for path_id, key in [(13, '_Color'), (14, '_Color'), (14, '_EmissionColor')]:
        color = dict(objects[path_id].read_typetree()['m_SavedProperties']['m_Colors'])[key]
        colors.append([color[channel] for channel in 'rgb'])

    asset = {
        'hoverHeight': height, 'hoverTime': hover_time, 'hoverKeys': hover_keys,
        'numberInterval': interval, 'rotation': -rotation, 'faceScale': face_scale,
        'scaleKeys': scale_keys, 'colors': colors,
        'shell': extract_mesh(objects[425]), 'digits': [extract_mesh(objects[i]) for i in digits],
        'result': extract_result_style(objects, media), 'confetti': extract_confetti(objects),
    }
    extract_sounds(args.data, media)
    output = args.project / 'src/game/assets/board-dice.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(asset, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'Exported the board dice to {output} ({output.stat().st_size:,} bytes)')


if __name__ == '__main__':
    main()
