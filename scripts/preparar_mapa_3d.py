"""FAST LOOK 3D · Convierte el archivo real de Sweet Home 3D (.sh3d) en recursos web para el visor.

Uso:  python scripts/preparar_mapa_3d.py mapa-fastlook/fastlookmodel1.sh3d
Salida: mapa-3d/fastlook/distribucion.json + mapa-3d/fastlook/modelos/<n>/*.obj|.mtl
(fuera de public/: se sirven sólo con sesión por /api/mapa-3d)

No inventa nada: copia la geometría OBJ y los colores MTL tal como vienen y toma posiciones, medidas (cm),
rotaciones, paredes, puertas y cámaras de Home.xml. Si encuentra un atributo que el visor todavía no sabe
interpretar (p. ej. modelRotation, niveles, habitaciones con piso), se detiene en lugar de dibujar algo distinto.
"""
import hashlib
import json
import shutil
import sys
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DESTINO = RAIZ / 'mapa-3d' / 'fastlook'
# Atributos de pieceOfFurniture/doorOrWindow que el visor sí respeta o que no afectan la geometría.
ATRIBUTOS_CONOCIDOS = {
    'id', 'catalogId', 'name', 'creator', 'model', 'icon', 'x', 'y', 'elevation', 'angle', 'width', 'depth', 'height',
    'modelMirrored', 'modelSize', 'license', 'movable', 'color', 'dropOnTopElevation', 'wallThickness', 'wallDistance',
    'cutOutShape', 'wallCutOutOnBothSides', 'visible', 'nameVisible', 'doorOrWindow',
}
NO_SOPORTADOS = {'modelRotation', 'pitch', 'roll', 'widthInPlan', 'depthInPlan', 'heightInPlan', 'modelTransformations', 'level'}


def numero(elemento, atributo, defecto=None):
    valor = elemento.get(atributo)
    return defecto if valor is None else round(float(valor), 3)


def color_argb(valor):
    return None if valor is None else '#' + valor[-6:].lower()


def main(ruta_sh3d):
    origen = Path(ruta_sh3d).resolve()
    datos = origen.read_bytes()
    with zipfile.ZipFile(origen) as archivo:
        nombres = set(archivo.namelist())
        if 'Home.xml' not in nombres:
            sys.exit('El .sh3d no trae Home.xml (se requiere Sweet Home 3D 5.3 o posterior).')
        home = ET.fromstring(archivo.read('Home.xml'))
        for etiqueta in ('level', 'room', 'furnitureGroup'):
            if home.find(etiqueta) is not None:
                sys.exit(f'Home.xml contiene <{etiqueta}>: el visor todavía no lo interpreta; actualizar el script antes de publicar.')

        if DESTINO.exists():
            shutil.rmtree(DESTINO)
        (DESTINO / 'modelos').mkdir(parents=True)
        modelos_copiados = {}

        def copiar_modelo(entrada):
            if entrada in modelos_copiados:
                return modelos_copiados[entrada]
            carpeta = entrada.split('/')[0]
            if entrada not in nombres:
                sys.exit(f'Falta el modelo {entrada} dentro del .sh3d.')
            salida = DESTINO / 'modelos' / carpeta
            salida.mkdir(exist_ok=True)
            nombre_obj = Path(entrada).name if '/' in entrada else 'modelo.obj'
            texto = archivo.read(entrada)
            (salida / nombre_obj).write_bytes(texto)
            for linea in texto.decode('utf-8', 'replace').splitlines():
                if linea.startswith('mtllib '):
                    mtl = f'{carpeta}/{linea[7:].strip()}'
                    if mtl in nombres:
                        (salida / Path(mtl).name).write_bytes(archivo.read(mtl))
                    else:
                        print(f'AVISO: {entrada} pide {mtl}, que no viene en el archivo; se usará color neutro.')
                if linea.startswith('map_'):
                    sys.exit(f'{entrada} usa texturas ({linea}); el script aún no las copia.')
            ruta = f'modelos/{carpeta}/{nombre_obj}'
            modelos_copiados[entrada] = ruta
            return ruta

        muebles = []
        for elemento in list(home.findall('pieceOfFurniture')) + list(home.findall('doorOrWindow')):
            desconocidos = set(elemento.attrib) - ATRIBUTOS_CONOCIDOS
            if desconocidos & NO_SOPORTADOS:
                sys.exit(f'{elemento.get("name")} usa {sorted(desconocidos & NO_SOPORTADOS)}: no soportado todavía.')
            if desconocidos:
                print(f'AVISO: {elemento.get("name")} trae atributos ignorados: {sorted(desconocidos)}')
            if elemento.get('visible') == 'false':
                continue
            muebles.append({
                'id': elemento.get('id'), 'nombre': elemento.get('name'), 'catalogo': elemento.get('catalogId'),
                'tipo': 'PUERTA' if elemento.tag == 'doorOrWindow' else 'MUEBLE',
                'modelo': copiar_modelo(elemento.get('model')),
                'x': numero(elemento, 'x'), 'y': numero(elemento, 'y'), 'elevacion': numero(elemento, 'elevation', 0.0),
                'angulo': numero(elemento, 'angle', 0.0), 'ancho': numero(elemento, 'width'), 'profundo': numero(elemento, 'depth'),
                'alto': numero(elemento, 'height'), 'espejo': elemento.get('modelMirrored') == 'true', 'color': color_argb(elemento.get('color')),
            })

        paredes = [{
            'id': p.get('id'), 'x1': numero(p, 'xStart'), 'y1': numero(p, 'yStart'), 'x2': numero(p, 'xEnd'), 'y2': numero(p, 'yEnd'),
            'alto': numero(p, 'height', numero(home, 'wallHeight', 250.0)), 'grosor': numero(p, 'thickness'),
        } for p in home.findall('wall')]
        if any(p.get('arcExtent') or p.get('heightAtEnd') for p in home.findall('wall')):
            sys.exit('Hay paredes curvas o inclinadas: el visor todavía no las interpreta.')

        def camara(elemento):
            return None if elemento is None else {k: numero(elemento, k) for k in ('x', 'y', 'z', 'yaw', 'pitch', 'fieldOfView')}

        ambiente = home.find('environment')
        distribucion = {
            'version': 1,
            'fuente': origen.name,
            'sha256': hashlib.sha256(datos).hexdigest(),
            'generado': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'unidades': 'cm',
            'alto_paredes': numero(home, 'wallHeight', 250.0),
            'ambiente': {'suelo': color_argb(ambiente.get('groundColor')) if ambiente is not None else '#a8a8a8',
                         'cielo': color_argb(ambiente.get('skyColor')) if ambiente is not None else '#cce4fc'},
            'camaras': {'observador': camara(home.find("observerCamera[@attribute='observerCamera']")),
                        'aerea': camara(home.find("camera[@attribute='topCamera']"))},
            'muebles': muebles,
            'paredes': paredes,
        }
        (DESTINO / 'distribucion.json').write_text(json.dumps(distribucion, ensure_ascii=False, indent=1), encoding='utf-8', newline='\n')
        print(f'OK: {len(muebles)} muebles/puertas, {len(paredes)} paredes, {len(modelos_copiados)} modelos -> {DESTINO.relative_to(RAIZ)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
