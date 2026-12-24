from pathlib import Path
from pypdf import PdfReader
d=Path('ui-validation/service-pdf')
for f in (d/'LAT-Feuille-rotation-fixture.pdf',d/'LAT-Feuille-SimBrief-fixture.pdf',d/'LAT-Feuille-affectation-fixture.pdf'):
    r=PdfReader(str(f)); assert len(r.pages)==1, (f,len(r.pages))
    p=r.pages[0]; assert abs(float(p.mediabox.width)-595)<3 and abs(float(p.mediabox.height)-842)<3
    t=' '.join((p.extract_text() or '').split())
    for expect in ['Feuille de service pilote','non destiné à l’exploitation aérienne réelle','Porte départ : À confirmer','Porte arrivée : À confirmer','LAT999','LFPG','CYUL','F-ATRI','A359','Non renseigné','aucune transmission']:
        assert expect in t,(expect,t)
    assert 'Une affectation ne réserve pas automatiquement' not in t, t
    assert 'Les heures planifiées ou estimées ne constituent pas' not in t, t
    if 'rotation' in f.name:
        for expect in ['LAT9350','LAT9351','Réservation avion confirmée','Programme serveur','2 h 00','2026-12-24 10:00Z']:
            assert expect in t,(expect,t)
    elif 'affectation' in f.name:
        for expect in ['LAT9350','LAT9351','Affectation pilote planifiée','réservation non confirmée','programme officiel daté']:
            assert expect.lower() in t.lower(),(expect,t)
        assert 'réservation avion confirmée' not in t.lower()
    else:
        for expect in ['Dossier SimBrief','Non réservé','Non renseigné']:
            assert expect in t,(expect,t)
    print(f.name,'A4 one page, extracted text and provenance verified')


f=d/'LAT-Feuille-previsionnelle-fixture.pdf'
r=PdfReader(str(f));assert len(r.pages)==1
p=r.pages[0];assert abs(float(p.mediabox.width)-595)<3 and abs(float(p.mediabox.height)-842)<3
t=' '.join((p.extract_text() or '').split())
for expect in ['PLANNING ÉQUIPAGE PRÉVISIONNEL','LAT999','LFPG','CYUL','F-ATRI','LAT9350','7 h 20','2026-12-25 17:50Z','Prévisionnel · non affecté']:
    assert expect in t,(expect,t)
print(f.name,'A4 one page, forecast labels and actual block/release times verified')
