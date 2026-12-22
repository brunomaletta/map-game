"""Tile unlabeled inland water independently of the active quiz."""

import json
from pathlib import Path
import subprocess

import shapely as geo
from shapely.geometry import mapping, shape


def tiles(lakes, rivers):
    # Match the renderer's eight-degree culling margin. Simplify before
    # clipping so adjacent pieces have identical vertices on tile edges.
    layers = {
        'lakes': (geo.STRtree(lakes), 'Polygon', geo.MultiPolygon),
        'rivers': (geo.STRtree(rivers), 'LineString', geo.MultiLineString),
    }
    for lon in range(-175, 180, 10):
        for lat in range(-85, 90, 10):
            cell = geo.box(lon - 5, lat - 5, lon + 5, lat + 5)
            water = {}
            for key, (tree, kind, multi) in layers.items():
                indices = sorted(tree.query(cell))
                if not indices:
                    continue
                clipped = geo.intersection(tree.geometries[indices], cell)
                parts = [p for p in geo.get_parts(clipped) if p.geom_type == kind and not p.is_empty]
                if parts:
                    water[key] = mapping(geo.orient_polygons(multi(parts), exterior_cw=True))
            if water:
                yield dict(center=[lon, lat], water=water)


def build_water(lakes, rivers, cards):
    # Include every playable body at all scales, using its scoring geometry
    # up close. The remaining Natural Earth features appear by zoom rank.
    basins = [shape(c['geometry']) for c in cards if c['region'] == 'Lakes']
    routes = [shape(c['geometry']) for c in cards if c['region'] in ('Rivers', 'Canals')]
    levels = []
    for rank, tolerance in [(3, .05), (5, .018), (8, .006)]:
        bodies = lakes[lakes.min_zoom <= rank].geometry.make_valid().simplify(tolerance)
        channels = rivers[rivers.min_zoom <= rank].geometry.simplify(tolerance)
        lakes_at_scale = basins if rank == 8 else geo.simplify(basins, tolerance)
        routes_at_scale = routes if rank == 8 else geo.simplify(routes, tolerance)
        polygons = geo.get_parts(geo.union_all([*lakes_at_scale, *bodies]))
        lines = geo.get_parts([*channels, *routes_at_scale])
        levels.append(list(tiles(polygons, lines)))
    subprocess.run(['node', Path(__file__).with_name('pack_map.cjs'), 'water'],
                   input=json.dumps(dict(levels=levels)), text=True, check=True)
