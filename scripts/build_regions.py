"""Build the regional games from Natural Earth 10m Admin 1."""

import json
import subprocess
import sys

import geopandas as gpd
import shapely as geo
from shapely.geometry import mapping

from build_map import ELLIPSOID, ROOT, tile_shapes

# Municipalities and special administrative regions use their own names.
CHINA = {
    "North China": {"BJ": "Beijing", "TJ": "Tianjin", "HE": "Shijiazhuang",
                    "SX": "Taiyuan", "NM": "Hohhot"},
    "Northeast China": {"LN": "Shenyang", "JL": "Changchun", "HL": "Harbin"},
    "East China": {"SH": "Shanghai", "JS": "Nanjing", "ZJ": "Hangzhou", "AH": "Hefei",
                   "FJ": "Fuzhou", "JX": "Nanchang", "SD": "Jinan", "TW": "Taipei"},
    "Central China": {"HA": "Zhengzhou", "HB": "Wuhan", "HN": "Changsha"},
    "South China": {"GD": "Guangzhou", "GX": "Nanning", "HI": "Haikou",
                    "HK": "Hong Kong", "MO": "Macao"},
    "Southwest China": {"CQ": "Chongqing", "SC": "Chengdu", "GZ": "Guiyang",
                        "YN": "Kunming", "XZ": "Lhasa"},
    "Northwest China": {"SN": "Xi’an", "GS": "Lanzhou", "QH": "Xining",
                        "NX": "Yinchuan", "XJ": "Ürümqi"},
}


BRAZIL = {
    "North": {"AC": "Rio Branco", "AP": "Macapá", "AM": "Manaus", "PA": "Belém",
              "RO": "Porto Velho", "RR": "Boa Vista", "TO": "Palmas"},
    "Northeast": {"AL": "Maceió", "BA": "Salvador", "CE": "Fortaleza", "MA": "São Luís",
                  "PB": "João Pessoa", "PE": "Recife", "PI": "Teresina", "RN": "Natal", "SE": "Aracaju"},
    "Central-West": {"DF": "Brasília", "GO": "Goiânia", "MT": "Cuiabá", "MS": "Campo Grande"},
    "Southeast": {"ES": "Vitória", "MG": "Belo Horizonte", "RJ": "Rio de Janeiro", "SP": "São Paulo"},
    "South": {"PR": "Curitiba", "RS": "Porto Alegre", "SC": "Florianópolis"},
}

CANADA = {
    "Western Canada": {"BC": "Victoria", "AB": "Edmonton", "SK": "Regina", "MB": "Winnipeg"},
    "Central Canada": {"ON": "Toronto", "QC": "Québec City"},
    "Atlantic Canada": {"NL": "St. John’s", "NB": "Fredericton", "NS": "Halifax", "PE": "Charlottetown"},
    "Northern Canada": {"YT": "Whitehorse", "NT": "Yellowknife", "NU": "Iqaluit"},
}

AUSTRALIA = {
    "West & Central": {"WA": "Perth", "NT": "Darwin", "SA": "Adelaide"},
    "Eastern Australia": {"QLD": "Brisbane", "NSW": "Sydney", "ACT": "Canberra",
                          "VIC": "Melbourne", "TAS": "Hobart"},
}


def build(source, prefix, groups, home, fit):
    # Keep the smaller island features in the same target as the mainland.
    # Jervis Bay has no separate prompt. Use the adjoining NSW coastline.
    codes = source.iso_3166_2.str[3:].replace({"X01~": "HI", "X02~": "NSW", "X03~": "TAS"})
    for code, short in [("HKG", "HK"), ("MAC", "MO"), ("TWN", "TW")]:
        codes.loc[source.adm0_a3 == code] = short
    names = dict(zip(codes, source.name_en))
    names.update(HI="Hainan", TW="Taiwan", HK="Hong Kong", MO="Macao",
                 DF="Federal District", NSW="New South Wales", TAS="Tasmania")
    shapes = {key: geo.coverage_union_all(source.geometry[codes == key].values)
              for key in sorted(set(codes))}
    assert geo.coverage_is_valid(list(shapes.values()))
    cards = []
    for region, pairs in groups.items():
        for key, capital in pairs.items():
            parts = geo.get_parts(shapes[key])
            area = sum(abs(ELLIPSOID.geometry_area_perimeter(p)[0]) for p in parts) / 1e6
            circle = geo.maximum_inscribed_circle(max(parts, key=lambda p: p.area), tolerance=.0001)
            cards.append(dict(id=prefix + "-" + key, name=names[key], capital=capital, region=region,
                              area=round(area, 2), focus=[round(v, 6) for v in circle.coords[0]]))
    assert len({c["id"] for c in cards}) == len(cards) == len(shapes)
    cards.sort(key=lambda c: -c["area"])
    levels = []
    for tolerance in [.09, .025, .004]:
        simplified = geo.coverage_simplify(list(shapes.values()), tolerance)
        regions = {prefix + "-" + k: shape for k, shape in zip(shapes, simplified)}
        tiles = []
        for center, pieces in tile_shapes(regions):
            features = [dict(type="Feature", id=key,
                             geometry=mapping(geo.orient_polygons(shape, exterior_cw=True)))
                        for key, shape in pieces.items()]
            tiles.append(dict(center=center, regions=dict(type="FeatureCollection", features=features)))
        levels.append(tiles)
    return dict(countries=cards, levels=levels, home=home, fit=fit,
                bounds=[round(v, 2) for v in source.total_bounds])


def main(archive):
    source = gpd.read_file(archive, where="adm0_a3 in ('CHN','HKG','MAC','TWN','BRA','CAN','AUS')")
    source.geometry = source.geometry.make_valid()
    cn = source[source.adm0_a3.isin(["CHN", "HKG", "MAC", "TWN"])]
    # Fit the main landmasses in the available width and height at 1x.
    maps = {
        "china": build(cn, "CN", CHINA, [103, 35], [1.16, 1.27]),
        "brazil": build(source[source.adm0_a3 == "BRA"], "BR", BRAZIL, [-53, -14], [1.13, 1.27]),
        "canada": build(source[source.adm0_a3 == "CAN"], "CA", CANADA, [-91, 63], [1.03, 1.16]),
        "australia": build(source[source.adm0_a3 == "AUS"], "AU", AUSTRALIA, [134, -27], [1.16, 1.39]),
    }
    subprocess.run(["node", ROOT / "scripts/pack_map.cjs", "regions"], check=True, text=True,
                   input=json.dumps(maps))


if __name__ == "__main__":
    main(sys.argv[1])
