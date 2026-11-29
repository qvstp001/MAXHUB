"""User-selected actor identities, independent of read-only source metadata."""
import json
import time


def resolve(db, name):
    row = db.execute('SELECT canonical FROM actor_aliases WHERE alias=?', (name,)).fetchone()
    return row['canonical'] if row else name


def actors_for(db, actors):
    result = {}
    for actor in actors:
        name = resolve(db, actor['name'])
        if name not in result:
            result[name] = {**actor, 'name': name}
        else:
            current = result[name]
            if actor.get('thumb') and (not current.get('thumb') or actor['name'] == name):
                current['thumb'] = actor['thumb']
            roles = list(dict.fromkeys(filter(None, [current.get('role'), actor.get('role')])))
            current['role'] = ' / '.join(roles)
    return list(result.values())


class Actors:
    def __init__(self, store):
        self.store = store
        with store.connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS actor_aliases (
                    alias TEXT PRIMARY KEY, canonical TEXT NOT NULL, added REAL NOT NULL,
                    CHECK(alias<>canonical));
                CREATE INDEX IF NOT EXISTS actor_aliases_canonical ON actor_aliases(canonical);
            ''')

    def resolve(self, name):
        with self.store.connect() as db:
            return resolve(db, name)

    def aliases(self, name):
        with self.store.connect() as db:
            return [r['alias'] for r in db.execute('SELECT alias FROM actor_aliases WHERE canonical=? ORDER BY alias', (resolve(db, name),))]

    @staticmethod
    def selection(db, target, names):
        if not isinstance(target, str) or not isinstance(names, list) or not 1 <= len(names) <= 100:
            raise ValueError('请选择保留的演员及 1–100 个要合并的演员')
        if any(not isinstance(n, str) or not n.strip() or len(n) > 200 or any(ord(c) < 32 for c in n) for n in [target, *names]):
            raise ValueError('演员姓名无效')
        target = resolve(db, target.strip())
        names = list(dict.fromkeys(resolve(db, n.strip()) for n in [target, *names]))
        if len(names) < 2:
            raise ValueError('至少选择两个不同的演员')
        for name in names:
            if not db.execute("SELECT 1 FROM facets f WHERE kind='actor' AND name=? AND EXISTS "
                              '(SELECT 1 FROM resources r WHERE r.movie_id=f.movie_id) LIMIT 1', (name,)).fetchone():
                raise ValueError('所选演员已变化，请刷新后重新选择')
        return target, names

    def merge(self, target, names, preview=False):
        if type(preview) is not bool:
            raise ValueError('preview 必须为布尔值')
        from .catalog import index_movie
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE' if not preview else 'BEGIN')
            target, names = self.selection(db, target, names)
            marks = ','.join('?' for _ in names)
            rows = db.execute("SELECT DISTINCT m.id,m.metadata FROM movies m JOIN facets f ON f.movie_id=m.id "
                              f"WHERE f.kind='actor' AND f.name IN ({marks})", names).fetchall()
            count = db.execute("SELECT count(DISTINCT f.movie_id) FROM facets f WHERE f.kind='actor' "
                               f"AND f.name IN ({marks}) AND EXISTS (SELECT 1 FROM resources r WHERE r.movie_id=f.movie_id)", names).fetchone()[0]
            result = dict(name=target, names=names, movie_count=count, preview=preview)
            if preview:
                return result
            sources = [name for name in names if name != target]
            for name in sources:
                db.execute('UPDATE actor_aliases SET canonical=? WHERE canonical=?', (target, name))
                db.execute('INSERT OR REPLACE INTO actor_aliases VALUES (?,?,?)', (name, target, time.time()))
            favorite = db.execute(f'SELECT min(added) FROM favorite_actors WHERE name IN ({marks})', names).fetchone()[0]
            if favorite is not None:
                db.execute(f'DELETE FROM favorite_actors WHERE name IN ({marks})', names)
                db.execute('INSERT INTO favorite_actors VALUES (?,?)', (target, favorite))
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='portrait_matches'").fetchone():
                binding = db.execute(f'SELECT * FROM portrait_matches WHERE name IN ({marks}) '
                                     'ORDER BY (name=?) DESC,updated DESC LIMIT 1', [*names, target]).fetchone()
                if binding:
                    db.execute(f'DELETE FROM portrait_matches WHERE name IN ({marks})', names)
                    db.execute('INSERT INTO portrait_matches VALUES (?,?,?)', (target, binding['match'], binding['updated']))
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='actor_portraits'").fetchone():
                # Retain the chosen primary portrait, otherwise prefer an uploaded source portrait.
                portrait = db.execute(f'SELECT * FROM actor_portraits WHERE name IN ({marks}) '
                                      "ORDER BY (name=?) DESC,(source='custom') DESC,updated DESC LIMIT 1", [*names, target]).fetchone()
                if portrait:
                    db.execute(f'DELETE FROM actor_portraits WHERE name IN ({marks})', names)
                    db.execute('INSERT INTO actor_portraits(name,file,updated,source) VALUES (?,?,?,?)',
                               (target, portrait['file'], portrait['updated'], portrait['source']))
            for row in rows:
                index_movie(db, row['id'], json.loads(row['metadata']))
            return result
