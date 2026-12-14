"""FAST LOOK 3D · Convierte el archivo real de Sweet Home 3D (.sh3d) en recursos web para el visor.

Uso:  python scripts/preparar_mapa_3d.py mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d
Salida: mapa-3d/fastlook/distribucion.json + mapa-3d/fastlook/modelos/<n>/*.obj|.mtl
(fuera de public/: se sirven sólo con sesión por /api/mapa-3d)

No inventa nada: copia la geometría OBJ y los colores MTL tal como vienen y toma posiciones, medidas (cm),
rotaciones, paredes, puertas y cámaras de Home.xml. Si encuentra un atributo que el visor todavía no sabe
interpretar (p. ej. modelRotation, niveles, habitaciones con piso), se detiene en lugar de dibujar algo distinto.
"""
import hashlib
import json
import math
import re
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
    'cutOutShape', 'wallCutOutOnBothSides', 'visible', 'nameVisible', 'doorOrWindow', 'description', 'information',
}
# Convención de ubicaciones (igual que utils/importadorSh3d.ts y la base de datos): «CODIGO | DESCRIPCION».
PATRON_CODIGO = re.compile(r'^[A-Z0-9][A-Z0-9./_-]{0,29}$')


def codigo_ubicacion(nombre):
    if not nombre or '|' not in nombre:
        return None
    codigo, descripcion = nombre.split('|', 1)
    codigo = re.sub(r'\s+', '', codigo).upper()
    return codigo if PATRON_CODIGO.match(codigo) and descripcion.strip() and '|' not in descripcion else None
NO_SOPORTADOS = {'modelRotation', 'pitch', 'roll', 'widthInPlan', 'depthInPlan', 'heightInPlan', 'modelTransformations', 'level'}
# Modelos ligeros que sustituyen la geometría pesada de un mueble (por nombre en Sweet Home 3D). Se aplican en cada regeneración.
# El mueble conserva id, posición, medidas y ángulo; el visor escala el modelo a esa caja, así que la caja del ligero debe ser proporcional.
SUSTITUCIONES = {'FastLook_Cascos': RAIZ / 'mapa-fastlook' / 'FastLook_Cascos_Lite.zip'}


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
        for etiqueta in ('level', 'room'):
            if home.find(etiqueta) is not None:
                sys.exit(f'Home.xml contiene <{etiqueta}>: el visor todavía no lo interpreta; actualizar el script antes de publicar.')

        # Sólo se regenera lo generado: ATRIBUCIONES.md y otros archivos escritos a mano se conservan.
        shutil.rmtree(DESTINO / 'modelos', ignore_errors=True)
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

        def sustituir_modelo(nombre, entrada):
            """Copia el modelo ligero junto al original (misma carpeta) tras comprobar que su caja es proporcional."""
            zip_ligero = SUSTITUCIONES[nombre]
            if not zip_ligero.exists():
                sys.exit(f'Falta {zip_ligero.relative_to(RAIZ)} para sustituir {nombre}.')
            with zipfile.ZipFile(zip_ligero) as ligero:
                objs = [n for n in ligero.namelist() if n.lower().endswith('.obj') and '/' not in n]
                if len(objs) != 1:
                    sys.exit(f'{zip_ligero.name} debe traer exactamente un .obj en la raíz.')
                texto = ligero.read(objs[0])
                if b'map_' in b''.join(ligero.read(n) for n in ligero.namelist() if n.lower().endswith('.mtl')):
                    sys.exit(f'{zip_ligero.name} usa texturas; el script aún no las copia.')
                def caja(datos):
                    v = [tuple(map(float, l.split()[1:4])) for l in datos.decode('utf-8', 'replace').splitlines() if l.startswith('v ')]
                    return [max(p[i] for p in v) - min(p[i] for p in v) for i in range(3)]
                original, nueva = caja(archivo.read(entrada)), caja(texto)
                if any(abs(o / n - original[0] / nueva[0]) > 0.01 * (original[0] / nueva[0]) for o, n in zip(original, nueva)):
                    sys.exit(f'{zip_ligero.name}: su caja {nueva} no es proporcional a la del original {original}.')
                carpeta = DESTINO / 'modelos' / entrada.split('/')[0]
                carpeta.mkdir(exist_ok=True)
                (carpeta / Path(objs[0]).name).write_bytes(texto)
                for linea in texto.decode('utf-8', 'replace').splitlines():
                    if linea.startswith('mtllib '):
                        mtl = linea[7:].strip()
                        if mtl not in ligero.namelist():
                            sys.exit(f'{zip_ligero.name} pide {mtl}, que no viene en el ZIP.')
                        (carpeta / mtl).write_bytes(ligero.read(mtl))
                print(f'Sustituido: {nombre} usa {zip_ligero.name} (caja {nueva} cm, original {original}).')
                return f'modelos/{entrada.split("/")[0]}/{Path(objs[0]).name}'

        muebles = []
        # Grupos: se aplanan. Sus objetos traen coordenadas absolutas en Home.xml; se comprueba que caigan dentro del grupo.
        grupo_de = {}
        for grupo in home.iter('furnitureGroup'):
            for hijo in grupo:
                if hijo.tag in ('pieceOfFurniture', 'doorOrWindow', 'furnitureGroup'):
                    grupo_de[hijo] = grupo
            if grupo.get('visible') == 'false':
                continue
            gx, gy, ga = numero(grupo, 'x'), numero(grupo, 'y'), numero(grupo, 'angle', 0.0)
            for hijo in grupo:
                if hijo.tag not in ('pieceOfFurniture', 'doorOrWindow'):
                    continue
                dx, dy = numero(hijo, 'x') - gx, numero(hijo, 'y') - gy
                lx, ly = dx * math.cos(-ga) - dy * math.sin(-ga), dx * math.sin(-ga) + dy * math.cos(-ga)
                if abs(lx) > numero(grupo, 'width') / 2 + 1 or abs(ly) > numero(grupo, 'depth') / 2 + 1:
                    sys.exit(f'{hijo.get("name")} queda fuera de su grupo {grupo.get("name")}: el script supone coordenadas absolutas; revisar antes de publicar.')
            # El grupo no se dibuja; queda como referencia (su caja) para la ubicación que lleve su nombre.
            muebles.append({
                'id': grupo.get('id'), 'nombre': grupo.get('name'), 'catalogo': None, 'tipo': 'GRUPO', 'modelo': None,
                'x': gx, 'y': gy, 'elevacion': numero(grupo, 'elevation', 0.0), 'angulo': ga, 'ancho': numero(grupo, 'width'),
                'profundo': numero(grupo, 'depth'), 'alto': numero(grupo, 'height'), 'espejo': False, 'color': None,
                **({'grupo': grupo_de[grupo].get('id')} if grupo in grupo_de else {}),
            })
        for elemento in list(home.iter('pieceOfFurniture')) + list(home.iter('doorOrWindow')):
            # Cajas FL_COMPARTIMENTO: sólo importa su caja (id, posición, medidas, giro); su aspecto se ignora porque no se dibujan.
            caja = elemento.tag == 'pieceOfFurniture' and (elemento.get('name') or '').strip().upper() == 'FL_COMPARTIMENTO'
            desconocidos = set() if caja else set(elemento.attrib) - ATRIBUTOS_CONOCIDOS
            if desconocidos & NO_SOPORTADOS:
                sys.exit(f'{elemento.get("name")} usa {sorted(desconocidos & NO_SOPORTADOS)}: no soportado todavía.')
            if desconocidos:
                print(f'AVISO: {elemento.get("name")} trae atributos ignorados: {sorted(desconocidos)}')
            grupo = grupo_de.get(elemento)
            oculto = elemento.get('visible') == 'false' or any(g.get('visible') == 'false' for g in [grupo] if g is not None)
            if oculto or caja:
                # Caja FL_COMPARTIMENTO (visible o no) o invisible con código = volumen de selección: no se dibuja, pero se puede tocar en el mapa.
                if caja or (codigo_ubicacion(elemento.get('name')) and elemento.tag == 'pieceOfFurniture'):
                    muebles.append({
                        'id': elemento.get('id'), 'nombre': elemento.get('name'), 'catalogo': None, 'tipo': 'VOLUMEN', 'modelo': None,
                        'x': numero(elemento, 'x'), 'y': numero(elemento, 'y'), 'elevacion': numero(elemento, 'elevation', 0.0),
                        'angulo': numero(elemento, 'angle', 0.0), 'ancho': numero(elemento, 'width'), 'profundo': numero(elemento, 'depth'),
                        'alto': numero(elemento, 'height'), 'espejo': False, 'color': None, **({'grupo': grupo.get('id')} if grupo is not None else {}),
                    })
                continue
            muebles.append({
                'id': elemento.get('id'), 'nombre': elemento.get('name'), 'catalogo': elemento.get('catalogId'),
                'tipo': 'PUERTA' if elemento.tag == 'doorOrWindow' else 'MUEBLE',
                'modelo': sustituir_modelo(elemento.get('name'), elemento.get('model')) if elemento.get('name') in SUSTITUCIONES else copiar_modelo(elemento.get('model')),
                'x': numero(elemento, 'x'), 'y': numero(elemento, 'y'), 'elevacion': numero(elemento, 'elevation', 0.0),
                'angulo': numero(elemento, 'angle', 0.0), 'ancho': numero(elemento, 'width'), 'profundo': numero(elemento, 'depth'),
                'alto': numero(elemento, 'height'), 'espejo': elemento.get('modelMirrored') == 'true', 'color': color_argb(elemento.get('color')),
                **({'grupo': grupo.get('id')} if grupo is not None else {}),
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
        volumenes = sum(1 for m in muebles if m['tipo'] == 'VOLUMEN')
        if volumenes:
            print(f'Volúmenes de selección (cajas FL_COMPARTIMENTO u objetos invisibles con código): {volumenes}')
        print(f'OK: {len(muebles)} muebles/puertas, {len(paredes)} paredes, {len(modelos_copiados)} modelos -> {DESTINO.relative_to(RAIZ)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
