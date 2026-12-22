"""Build the feature deck from the catalogue and Natural Earth 1:10m physical layers."""

import json
import sys
from pathlib import Path

import geopandas as gpd
import shapely as geo
from build_water import build_water

ROOT = Path(__file__).resolve().parents[1]
# Approximate the passages missing from Natural Earth or recorded as
# thin label paths. Clip to the land layer to keep the coasts playable.
PASSAGES = {
    'Strait of Hormuz': [(55.3, 26.5), (55.4, 27.17), (56.5, 27.22), (57.2, 26.9),
                         (57.2, 25.7), (56.32, 25.7), (56.2, 26.3)],
    'Strait of Gibraltar': [(-6, 36.2), (-5.25, 36.16), (-5.25, 35.83), (-5.95, 35.75)],
    'Bering Strait': [(-171, 65.1), (-171, 66.6), (-166, 66.6), (-166, 65.1)],
    'Bab-el-Mandeb': [(42.95, 12.88), (43.4, 13.08), (43.86, 12.49), (43.36, 12.25)],
    'Drake Passage': [(-69, -55.9), (-60, -55.9), (-60, -63), (-69, -63.5)],
}
# Centerlines for three smaller canals and river mouths that the river
# layer leaves off where it meets a broad tidal estuary.
ROUTES = {
    'Kiel Canal': [(9.12,53.89), (9.17,53.91), (9.23,53.95), (9.29,53.98), (9.32,54.05),
                   (9.29,54.11), (9.37,54.16), (9.46,54.23), (9.57,54.27), (9.66,54.29),
                   (9.78,54.31), (9.93,54.33), (10.04,54.36), (10.09,54.35), (10.15,54.37)],
    'Corinth Canal': [(22.958,37.953), (22.984,37.935), (23.009,37.917)],
    'Welland Canal': [(-79.22,43.23), (-79.21,43.19), (-79.19,43.15), (-79.19,43.11),
                      (-79.21,43.07), (-79.21,43.01), (-79.24,42.96), (-79.25,42.93), (-79.25,42.87)],
    'Amazon River': [(-52.71,-1.58), (-51.93,-1.48), (-51.55,-1), (-51.28,-.31), (-50.3,.22)],
    'Yangtze': [(119.61,32.2), (120.31,31.94), (120.95,31.79), (121.4,31.43), (121.92,31.32)],
    'Thames': [(.38,51.45), (.55,51.5), (.89,51.49)],
    'Congo River': [(13.18,-5.83), (12.85,-5.81), (12.44,-5.99), (12.34,-6.03)],
}
BRANCHES = {
    'Nile': ['White Nile', 'Blue Nile', 'Damietta Branch', 'Rosetta Branch'],
    'Yangtze': ['Jinsha', 'Tongtian', 'Tuotuo He'],
    'Danube': ['Chilia branch', 'Sulina branch', 'Sfântu Gheorghe branch'],
    'Congo River': ['Lualaba'], 'Yellow River': ['Huang'], 'Indus River': ['Sengge Zangbo'],
    'Brahmaputra River': ['Yarlung', 'Maquan'],
}
WATER = {
    'Mediterranean Sea': ['Tyrrhenian Sea', 'Gulf of Lion', 'Adriatic Sea', 'Ionian Sea',
                          'Balearic Sea', 'Aegean Sea', 'Ligurian Sea', 'Alboran Sea'],
    'Red Sea': ['Gulf of Suez', 'Gulf of Aqaba'], 'Gulf of Mexico': ['Bay of Campeche'],
    'Baltic Sea': ['Gulf of Finland', 'Gulf of Riga', 'Gulf of Bothnia'],
    'Lake Huron': ['Georgian Bay', 'North Channel', 'Saginaw Bay'],
    'Lake Superior': ['Whitefish Bay'],
}


def layer(folder, name):
    table = gpd.read_file(folder / (name + '.zip'))
    table.columns = table.columns.str.lower()
    if 'name_en' in table:
        table['title'] = table.name_en.fillna(table.name)
    return table


def main(folder):
    land = geo.get_parts(layer(folder, 'land').geometry.union_all())
    rivers = layer(folder, 'rivers_lake_centerlines')
    lakes = layer(folder, 'lakes')
    marine = layer(folder, 'geography_marine_polys')
    regions = layer(folder, 'geography_regions_polys')
    cards = json.loads((ROOT / 'scripts/features.json').read_text())
    quiz_lakes, quiz_rivers = set(), set()
    for card in cards:
        name, group = card['name'], card['region']
        if group == 'Mountains':
            shape = geo.Point(card.pop('location'))
        elif group == 'Islands':
            island, = land[geo.intersects(land, geo.Point(card.pop('location')))]
            shape = geo.Polygon(island.exterior)
        elif group == 'Deserts':
            shape = regions[regions.title == name.replace('Taklamakan Desert', 'Taklamakan')].geometry.union_all()
        elif group in ('Rivers', 'Canals'):
            key = name.removesuffix(' River')
            channels = rivers[rivers.title.isin([key, *BRANCHES.get(name, [])])]
            if name == 'Rio Grande':
                channels = rivers[rivers.rivernum == 110]
            if name == 'Colorado River':
                channels = rivers[rivers.rivernum == 163]
            quiz_rivers.update(channels.index)
            parts = list(channels.geometry)
            if name == 'Paraná River':
                # The Paraguay shares its identifier with the lower Paraná.
                row, = rivers.index[rivers.rivernum == 36]
                paraguay, *lower = geo.get_parts(rivers.at[row, 'geometry'])
                rivers.at[row, 'geometry'] = paraguay
                parts.extend(lower)
            if name in ROUTES:
                parts.append(geo.LineString(ROUTES[name]))
            shape = geo.line_merge(geo.union_all(parts))
        elif group == 'Lakes' and name != 'Caspian Sea':
            key = name.removeprefix('Lake ').removesuffix(' Lake').replace('Victoria', 'Nyanza')
            basins = lakes[lakes.title.isin([key, *WATER.get(name, [])])]
            quiz_lakes.update(basins.index)
            shape = basins.geometry.union_all()
        else:
            if name in PASSAGES:
                shape = geo.Polygon(PASSAGES[name])
            else:
                shape = marine[marine.title.isin([name, *WATER.get(name, [])])].geometry.union_all()
            for coast in land[geo.intersects(land, shape)]:
                shape = shape.difference(coast)
        assert not shape.is_empty, name
        if shape.area:
            # Drop sub-pixel rocks and slivers, and use D3's clockwise exterior winding.
            parts = [geo.Polygon(p.exterior, [h for h in p.interiors if geo.Polygon(h).area > .005])
                     for p in geo.get_parts(shape) if p.area > .00001]
            shape = geo.orient_polygons(geo.MultiPolygon(parts).simplify(.008), exterior_cw=True)
            focus = geo.maximum_inscribed_circle(shape, tolerance=.003).coords[0]
        elif shape.length:
            shape = shape.simplify(.002 if group == 'Canals' else .006)
            focus = shape.interpolate(.5, normalized=True).coords[0]
        else:
            focus = shape.coords[0]
        card['focus'] = [round(n, 5) for n in focus]
        card['geometry'] = json.loads(geo.to_geojson(shape), parse_float=lambda v: round(float(v), 5))
        assert (ROOT / 'assets/photos' / card['photo']).exists()
    data = ',\n'.join(json.dumps(c, ensure_ascii=False, separators=(',', ':')) for c in cards)
    (ROOT / 'assets/features.js').write_text('// Generated by scripts/build_features.py.\nconst features = [\n' + data + '\n]\n')
    build_water(lakes.drop(index=list(quiz_lakes)), rivers.drop(index=list(quiz_rivers)), cards)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
