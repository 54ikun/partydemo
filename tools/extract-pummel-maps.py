"""Export the active boards from the supplied Unity Player build (Unity 2017.4.0f1).

Run with Python, UnityPy, NumPy and Pillow. Pass the installation's PummelParty_Data
directory and the destination project root. Geometry is grouped into GLB primitives
by material. Node IDs follow active children of BoardSquares in the scene hierarchy.
"""
import argparse
import io
import json
import struct
from collections import defaultdict
from functools import cache
from pathlib import Path

import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler
from UnityPy.classes.PPtr import PPtr


def vec(vector, axes):
    return np.array([getattr(vector, axis) for axis in axes])


def transform(obj):
    x, y, z, w = vec(obj.m_LocalRotation, 'xyzw')
    rotation = np.array([
        [1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
        [2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w)],
        [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y)],
    ])
    matrix = np.eye(4)
    matrix[:3, :3] = rotation @ np.diag(vec(obj.m_LocalScale, 'xyz'))
    matrix[:3, 3] = vec(obj.m_LocalPosition, 'xyz')
    return matrix


def pointer_key(pointer):
    return pointer.deref().assets_file.name, pointer.path_id


class Glb:
    def __init__(self):
        self.doc = {
            'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': []}],
            'nodes': [], 'meshes': [], 'materials': [], 'textures': [],
            'images': [], 'bufferViews': [], 'accessors': [], 'buffers': [],
        }
        self.binary = bytearray()

    def add(self, kind, data):
        entries = self.doc[kind]
        entries.append(data)
        return len(entries) - 1

    def view(self, data, target=None):
        self.binary.extend(b'\0' * (-len(self.binary) % 4))
        entry = {'buffer': 0, 'byteOffset': len(self.binary), 'byteLength': len(data)}
        if target:
            entry['target'] = target
        self.binary.extend(data)
        return self.add('bufferViews', entry)

    def accessor(self, array, kind, component, target, bounds=False):
        entry = {'bufferView': self.view(array.tobytes(), target), 'type': kind,
                 'componentType': component, 'count': len(array)}
        if bounds:
            entry.update(min=array.min(axis=0).tolist(), max=array.max(axis=0).tolist())
        return self.add('accessors', entry)

    def write(self, path):
        self.binary.extend(b'\0' * (-len(self.binary) % 4))
        self.doc['buffers'] = [{'byteLength': len(self.binary)}]
        header = json.dumps(self.doc, separators=(',', ':')).encode()
        header += b' ' * (-len(header) % 4)
        with path.open('wb') as file:
            file.write(struct.pack('<4sIIII', b'glTF', 2, 28 + len(header) + len(self.binary),
                                   len(header), 0x4e4f534a))
            file.write(header)
            file.write(struct.pack('<II', len(self.binary), 0x004e4942))
            file.write(self.binary)


class MapScene:
    def __init__(self, source, level):
        env = UnityPy.load(str(source / f'level{level}'))
        self.file = next(iter(env.files.values()))
        self.file.load_dependencies()
        self.games = {}
        self.components = defaultdict(dict)
        self.scripts = {}
        self.script_owners = {}
        for obj in self.file.objects.values():
            kind = obj.type.name
            if kind not in ('GameObject', 'Transform', 'MeshFilter', 'MeshRenderer',
                            'SkinnedMeshRenderer', 'MonoBehaviour'):
                continue
            value = obj.read(check_read=kind != 'MonoBehaviour')
            if kind == 'GameObject':
                self.games[obj.path_id] = value
                continue
            game = value.m_GameObject.path_id
            if not game:
                continue
            if kind == 'MonoBehaviour':
                if not value.m_Script.path_id:
                    continue
                kind = value.m_Script.deref_parse_as_object().m_ClassName
                self.scripts[obj.path_id] = kind
                self.script_owners[obj.path_id] = game
            self.components[game][kind] = obj.path_id, value
        self.center = np.zeros(3)
        self.water_parent = None

    def game_for_transform(self, path_id):
        return self.file.objects[path_id].read().m_GameObject.path_id

    @cache
    def ancestry(self, game):
        current = self.components[game]['Transform'][1]
        if not current.m_Father.path_id:
            return (game,)
        return (*self.ancestry(current.m_Father.deref_parse_as_object().m_GameObject.path_id), game)

    @cache
    def world(self, game):
        current = self.components[game]['Transform'][1]
        local = transform(current)
        ancestors = self.ancestry(game)
        return self.world(ancestors[-2]) @ local if len(ancestors) > 1 else local

    def active(self, game):
        return all(self.games[parent].m_IsActive for parent in self.ancestry(game))

    def convert(self, positions):
        return (positions - self.center) * [-1, 1, 1]

    def routes(self):
        squares = next(game for game in self.games if self.games[game].m_Name == 'BoardSquares')
        children = [self.game_for_transform(c.path_id)
                    for c in self.components[squares]['Transform'][1].m_Children]
        games = [g for g in children if self.active(g) and 'BoardNode' in self.components[g]]
        node_ids = {self.components[g]['BoardNode'][0]: i for i, g in enumerate(games)}
        positions = np.array([self.world(g)[:3, 3] for g in games])
        self.center = (positions.min(axis=0) + positions.max(axis=0)) / 2
        self.center[1] = 0
        tide_event = next((key for key, value in self.scripts.items()
                           if value == 'PirateMapMainBoardEvent'), None)
        flood = None
        if tide_event:
            data = self.file.objects[tide_event].get_raw_data()
            low, high, seconds = struct.unpack_from('<3f', data, 60)
            self.water_parent = self.game_for_transform(struct.unpack_from('<q', data, 76)[0])
            flood = {'height': round(high - low, 3), 'seconds': seconds}
        nodes = []
        for i, game in enumerate(games):
            components = self.components[game]
            raw = self.file.objects[components['BoardNode'][0]].get_raw_data()
            kind, _, action, count = struct.unpack_from('<4i', raw, 32)
            edges = []
            # Each BoardNodeConnection has transition, direction, node PPtr, and two tangent vectors.
            for k in range(count):
                start = 48 + 44*k
                transition, direction, file_id, target = struct.unpack_from('<3iq', raw, start)
                if direction == 1 and file_id == 0:
                    assert target in node_ids, (game, target)
                    edges.append([node_ids[target], transition])
            event_offset = 48 + 44*count
            reference = struct.unpack_from('<q', raw, event_offset + 4)[0]
            event = self.scripts.get(reference)
            model = self.games[game].m_Name
            pos = self.convert(positions[i]).round(4).tolist()
            node = {'name': model, 'position': pos, 'kind': kind, 'action': action, 'edges': edges}
            if event:
                node['event'] = event
                node['eventObject'] = self.games[self.script_owners[reference]].m_Name
            nodes.append(node)
        assert len([node for node in nodes if node['kind'] == 1]) == 1
        assert all(node['edges'] for node in nodes)
        return {'nodes': nodes, **({'flood': flood} if flood else {})}

    def export(self, path):
        glb = Glb()
        groups = defaultdict(list)

        @cache
        def texture(key):
            obj = refs[key].deref_parse_as_object()
            pic = obj.image.convert('RGBA')
            pic.thumbnail((1024, 1024))
            buf = io.BytesIO()
            transparent = pic.getchannel('A').getextrema()[0] < 230
            if transparent:
                pic.save(buf, format='PNG', optimize=True)
            else:
                pic.convert('RGB').save(buf, format='JPEG', quality=92, optimize=True)
            image = glb.add('images', {'name': obj.m_Name, 'bufferView': glb.view(buf.getvalue()),
                                      'mimeType': 'image/png' if transparent else 'image/jpeg'})
            return glb.add('textures', {'source': image}), transparent

        @cache
        def material(key):
            obj = refs[key].deref_parse_as_object()
            saved = obj.m_SavedProperties
            colors = dict(saved.m_Colors)
            texenv = dict(saved.m_TexEnvs)
            color = colors.get('_Color')
            factor = ([float(np.clip(c, 0, 1)) for c in vec(color, 'rgb')] + [1]
                      if color else [1, 1, 1, 1])
            pbr = {'baseColorFactor': factor, 'roughnessFactor': 0.9, 'metallicFactor': 0}
            mapping = texenv.get('_MainTex') or texenv.get('_BaseMap')
            tiling, offset = np.ones(2), np.zeros(2)
            name = obj.m_Name
            foliage = any(part in name for part in ('Grass', 'Flower', 'Palm', 'Vines', 'Plants'))
            cutout = False
            if mapping and mapping.m_Texture.path_id:
                tk = pointer_key(mapping.m_Texture)
                refs[tk] = mapping.m_Texture
                index, transparent = texture(tk)
                pbr['baseColorTexture'] = {'index': index}
                cutout = foliage and transparent
                tiling, offset = vec(mapping.m_Scale, 'xy'), vec(mapping.m_Offset, 'xy')
            if 'LowPolyOil' in name:
                pbr['baseColorFactor'] = [0.037, 0.047, 0.024, 1]
                pbr['roughnessFactor'] = 0.26
            if 'water' in name.lower():
                pbr['baseColorFactor'] = [0.023, 0.39, 0.41, 1]
                pbr['roughnessFactor'] = 0.48
            data = {'name': name, 'pbrMetallicRoughness': pbr, 'doubleSided': True}
            if cutout:
                data.update(alphaMode='MASK', alphaCutoff=0.4)
            index = glb.add('materials', data)
            return index, tiling, offset

        @cache
        def mesh(key):
            obj = refs[key].deref_parse_as_object()
            handler = MeshHandler(obj)
            handler.process()
            positions = np.asarray(handler.m_Vertices)
            normals = np.asarray(handler.m_Normals) if handler.m_Normals else np.zeros_like(positions)
            uvs = (np.asarray(handler.m_UV0)[:, :2] if handler.m_UV0
                   else np.zeros((len(positions), 2)))
            return positions, normals, uvs, handler.get_triangles()

        refs = {}
        renderer_count = 0
        for game, components in self.components.items():
            renderer_entry = components.get('MeshRenderer') or components.get('SkinnedMeshRenderer')
            if not renderer_entry or 'Transform' not in components or not self.active(game):
                continue
            ancestry = self.ancestry(game)
            names = [self.games[g].m_Name for g in ancestry]
            tile = names[0] == 'BoardSquares' and len(names) > 2 and 'BoardNode' in self.components[ancestry[1]]
            board_world = names[0] == 'BoardWorld' and len(names) > 1 and names[1] in ('Static', 'NonStatic', 'Events', 'Things')
            if not (tile or board_world):
                continue
            renderer = renderer_entry[1]
            if not renderer.m_Enabled:
                continue
            source = (components['MeshFilter'][1] if 'MeshFilter' in components else renderer).m_Mesh
            if not source.path_id:
                continue
            renderer_count += 1
            key = pointer_key(source)
            refs[key] = source
            vertices, normals, uvs, submeshes = mesh(key)
            batch = renderer.m_StaticBatchInfo
            batched = batch and batch.subMeshCount > 0
            first = batch.firstSubMesh if batched else 0
            count = batch.subMeshCount if batched else len(submeshes)
            # Unity's static batches are already in world space.
            matrix = np.eye(4) if batched else self.world(game)
            group = 'Tiles' if tile else 'Environment'
            if self.water_parent in ancestry:
                group = 'TidalWater'
            if names[1] == 'Events' and names[2].startswith('CraneEvent'):
                group = names[2]
            for k in range(count):
                if k >= len(renderer.m_Materials):
                    break
                ptr = renderer.m_Materials[k]
                submesh = np.asarray(submeshes[first+k], dtype=np.int64)
                if not ptr.path_id or not submesh.size:
                    continue
                matkey = pointer_key(ptr)
                mat_name = ptr.deref_parse_as_object().m_Name
                if mat_name == 'LowPolyWaterStencil' or (mat_name == 'LowPolyWaterSpecular' and group != 'TidalWater'):
                    continue
                refs[matkey] = ptr
                mat, tiling, offset = material(matkey)
                ids, local = np.unique(submesh, return_inverse=True)
                rotation = matrix[:3, :3]
                pos = self.convert(vertices[ids] @ rotation.T + matrix[:3, 3])
                nor = normals[ids] @ np.linalg.pinv(rotation)
                nor *= [-1, 1, 1]
                norm = np.linalg.norm(nor, axis=1)
                nor[norm > 0] /= norm[norm > 0, None]
                nor[norm == 0] = [0, 1, 0]
                uv = uvs[ids] * tiling + offset
                uv[:, 1] = 1 - uv[:, 1]
                tri = local.reshape((-1, 3))
                if np.linalg.det(rotation) >= 0:
                    tri = tri[:, [0, 2, 1]]
                groups[group, mat].append((pos, nor, uv, tri))

        worm_event = next((key for key, value in self.scripts.items()
                           if value == 'PostApoclypseMapEvent'), None)
        if worm_event:
            raw = self.file.objects[worm_event].get_raw_data()
            source_file, source_path = struct.unpack_from('<iq', raw, 60)
            prefab = PPtr(m_FileID=source_file, m_PathID=source_path, assetsfile=self.file)
            root = prefab.deref_parse_as_object()

            def descendant_renderer(game):
                components = [value.component.deref() for value in game.m_Component]
                for component in components:
                    if component.type.name == 'SkinnedMeshRenderer':
                        return component.read()
                    if component.type.name == 'Transform':
                        for child in component.read().m_Children:
                            child_game = child.deref_parse_as_object().m_GameObject.deref_parse_as_object()
                            found = descendant_renderer(child_game)
                            if found:
                                return found
                return None

            renderer = descendant_renderer(root)
            assert renderer is not None
            key = pointer_key(renderer.m_Mesh)
            refs[key] = renderer.m_Mesh
            vertices, normals, uvs, submeshes = mesh(key)
            for triangles, ptr in zip(submeshes, renderer.m_Materials):
                matkey = pointer_key(ptr)
                refs[matkey] = ptr
                mat, tiling, offset = material(matkey)
                coords = vertices * [-1, 1, 1]
                coords[:, 1] -= coords[:, 1].min()
                uv = uvs * tiling + offset
                uv[:, 1] = 1 - uv[:, 1]
                groups['SandWorm', mat].append((coords, normals * [-1, 1, 1], uv,
                                                np.asarray(triangles)[:, [0, 2, 1]]))

        primitives = defaultdict(list)
        for (group, mat), pieces in groups.items():
            vertex_arrays, normal_arrays, uv_arrays, _ = zip(*pieces)
            pos, nor, uv = (np.concatenate(arrays).astype('<f4')
                            for arrays in (vertex_arrays, normal_arrays, uv_arrays))
            indices = []
            base = 0
            for vertices, _, _, tri in pieces:
                indices.append(tri.flatten() + base)
                base += len(vertices)
            indices = np.concatenate(indices)
            small = base < 65536
            index = glb.accessor(indices.astype('<u2' if small else '<u4'), 'SCALAR',
                                 5123 if small else 5125, 34963)
            attributes = {
                'POSITION': glb.accessor(pos, 'VEC3', 5126, 34962, True),
                'NORMAL': glb.accessor(nor, 'VEC3', 5126, 34962),
                'TEXCOORD_0': glb.accessor(uv, 'VEC2', 5126, 34962),
            }
            primitives[group].append({'indices': index, 'attributes': attributes, 'material': mat})
        for group, values in primitives.items():
            mesh_id = glb.add('meshes', {'name': group, 'primitives': values})
            node = glb.add('nodes', {'name': group, 'mesh': mesh_id})
            glb.doc['scenes'][0]['nodes'].append(node)
        glb.write(path)
        print(f'{path.name}: {renderer_count} renderers, {len(groups)} primitives, {path.stat().st_size:,} bytes')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('project', type=Path)
    args = parser.parse_args()
    destination = args.project / 'public/assets/maps'
    data_dir = args.project / 'src/domain/maps'
    destination.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)
    settings = UnityPy.load(str(args.data / 'globalgamemanagers'))
    build = next(obj for obj in settings.objects if obj.type.name == 'BuildSettings')
    scenes = build.read_typetree()['scenes']
    for name, original in [('pirate', 'PirateMap_Scene'), ('rusty-ruins', 'PostApocMap_Scene')]:
        level = next(i for i, scene in enumerate(scenes) if Path(scene).stem == original)
        scene = MapScene(args.data, level)
        board = scene.routes()
        board['sourceScene'] = original
        scene.export(destination / f'{name}.glb')
        nodes = board.pop('nodes')
        metadata = json.dumps(board, indent=2).removesuffix('\n}') + ',\n  "nodes": [\n'
        rows = ',\n'.join('    ' + json.dumps(node) for node in nodes)
        (data_dir / f'{name}.json').write_text(metadata + rows + '\n  ]\n}\n', encoding='utf-8')
        print(name, len(nodes), sum(len(n['edges']) for n in nodes))


if __name__ == '__main__':
    main()
