import json, urllib.request, http.cookiejar, os, sys
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8098'
def client():
    j = http.cookiejar.CookieJar(); o = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(j))
    def call(m, p, d=None, raw=None, expect=200):
        data = raw if raw is not None else (json.dumps(d).encode() if d is not None else None)
        r = urllib.request.Request(B + p, data=data, method=m, headers={'Content-Type': 'application/json'})
        try: resp = o.open(r); code, body = resp.status, resp.read()
        except urllib.error.HTTPError as e: code, body = e.code, e.read()
        try: js = json.loads(body)
        except Exception: js = body
        assert code == expect, f'{m} {p} -> {code} {js}'
        return js
    return call
def up(c, name, data, path='/api/upload'):
    import random, string; u = ''.join(random.choices(string.ascii_lowercase+string.digits, k=16)); C = 700*1024
    for i in range(0, max(1, (len(data)+C-1)//C)): c('POST', f'{path}?u={u}&i={i}', raw=data[i*C:(i+1)*C])
    return c('POST', f'{path}?u={u}&done=1&size={len(data)}&name={name}&mime=application/pdf')['upload_id']

adm = client()
adm('POST', '/api/login', {'phone': '9959959524', 'password': 'ownerpass1'})
me = adm('GET', '/api/me'); assert me['user']['role'] == 'admin'; print('login ok', me['org'])
adm('POST', '/api/projects', {'name': 'Main Hospital Building', 'location': 'Anantapur'})
pid = adm('GET', '/api/lookups')['projects'][0]['id']
adm('POST', '/api/depts', {'project_id': pid, 'name': 'Operation Theatres', 'floor': '4th floor'})
did = adm('GET', '/api/lookups')['depts'][0]['id']
ids = {}
for name, ph, role in [('Dr Dean', '9000000001', 'dean'), ('GM Rao', '9000000002', 'gm'), ('Eng Ravi', '9000000003', 'staff'), ('Arch Suma', '9000000004', 'staff'), ('Acc Lakshmi', '9000000005', 'accounts')]:
    r = adm('POST', '/api/users', {'name': name, 'phone': ph, 'role': role, 'dept_id': did}); ids[role if role != 'staff' else name] = (r['id'], r['password'])
print('users added', {k: v[0] for k, v in ids.items()})
dean = client(); dean('POST', '/api/login', {'phone': '9000000001', 'password': ids['dean'][1]})
ravi = client(); ravi('POST', '/api/login', {'phone': '9000000003', 'password': ids['Eng Ravi'][1]})
suma = client(); suma('POST', '/api/login', {'phone': '9000000004', 'password': ids['Arch Suma'][1]})
acc = client(); acc('POST', '/api/login', {'phone': '9000000005', 'password': ids['accounts'][1]})
# staff cannot create task
ravi('POST', '/api/tasks', {'title': 'x', 'assignee_id': 1}, expect=403)
# Dean assigns OT design to Ravi with a brief document
f1 = up(dean, 'OT_brief.pdf', b'%PDF-1.4 brief' + b'x' * 900000)
t = dean('POST', '/api/tasks', {'title': 'Design 8 OT layout on 4th floor', 'description': 'As per NMC', 'assignee_id': ids['Eng Ravi'][0], 'dept_id': did, 'project_id': pid, 'priority': 'high', 'due_date': '2026-12-31', 'files': [f1]})['id']
assert ravi('GET', '/api/dashboard')['my_todo'] == 1
suma('GET', f'/api/tasks/{t}', expect=403)  # not involved yet
ravi('POST', f'/api/tasks/{t}/action', {'action': 'accept'})
f2 = up(ravi, 'OT_layout_draft.pdf', b'%PDF-1.4 draft')
ravi('POST', f'/api/tasks/{t}/action', {'action': 'forward', 'to': ids['Arch Suma'][0], 'remarks': 'Please check gas lines', 'files': [f2]})
s = suma('GET', f'/api/tasks/{t}'); assert s['task']['holder']['name'] == 'Arch Suma' and s['task']['status'] == 'assigned'
suma('POST', f'/api/tasks/{t}/action', {'action': 'accept'})
suma('POST', f'/api/tasks/{t}/action', {'action': 'submit', 'remarks': 'Layout ready', 'files': [up(suma, 'OT_layout_v1.pdf', b'%PDF v1')]})
d = dean('GET', f'/api/tasks/{t}')['task']; assert d['status'] == 'under_review' and d['holder']['name'] == 'Dr Dean'
dean('POST', f'/api/tasks/{t}/action', {'action': 'correction'}, expect=400)  # remarks needed
dean('POST', f'/api/tasks/{t}/action', {'action': 'correction', 'remarks': 'Add scrub area between OT 3 and 4'})
x = suma('GET', f'/api/tasks/{t}')['task']; assert x['status'] == 'correction' and x['holder']['name'] == 'Arch Suma'
suma('POST', f'/api/tasks/{t}/action', {'action': 'submit', 'remarks': 'Corrected', 'files': [up(suma, 'OT_layout_v2.pdf', b'%PDF v2')]})
dean('POST', f'/api/tasks/{t}/action', {'action': 'approve', 'remarks': 'Approved. Invite tenders.'})
full = dean('GET', f'/api/tasks/{t}'); assert full['task']['status'] == 'completed'
print('task flow ok:', ' → '.join(e['action'] for e in full['events']), '| files:', len(full['files']))
fid = full['files'][-1]['id']; assert ravi('GET', f'/api/file/{fid}') == b'%PDF v2'
# tender from the approved design
c1 = dean('POST', '/api/companies', {'name': 'Medi Modular OT Pvt Ltd', 'phone': '9111111111', 'gst': '37abcde1234f1z5'})['id']
c2 = dean('POST', '/api/companies', {'name': 'Sterile Systems India', 'phone': '9222222222'})['id']
c3 = dean('POST', '/api/companies', {'name': 'OT Build Co', 'phone': '9333333333'})['id']
tn = dean('POST', '/api/tenders', {'title': 'Modular OT – 8 theatres', 'dept_id': did, 'task_id': t, 'copy_task_files': True, 'scope': 'Supply & install', 'last_date': '2027-01-15'})['id']
inv = dean('POST', f'/api/tenders/{tn}/invite', {'company_ids': [c1, c2, c3]})['invites']; assert len(inv) == 3
vendor = client()
v = vendor('GET', f'/api/v/{inv[0]["token"]}'); assert v['company'] == 'Medi Modular OT Pvt Ltd' and len(v['files']) >= 1
vf = v['files'][0]['id']; vendor('GET', f'/api/v/{inv[0]["token"]}/file/{vf}')
vq = up(vendor, 'quote_medimodular.pdf', b'%PDF quote', path=f'/api/v/{inv[0]["token"]}/upload')
vendor('POST', f'/api/v/{inv[0]["token"]}/quote', {'amount': '1,20,00,000', 'gst_pct': 18, 'validity': '60 days', 'files': [vq]})
vendor('POST', f'/api/v/{inv[1]["token"]}/quote', {'amount': 11500000, 'gst_pct': 18})
dean('POST', f'/api/tenders/{tn}/quote', {'company_id': c3, 'amount': 12500000, 'gst_pct': 12})
td = dean('GET', f'/api/tenders/{tn}')['tender']
print('quotes (lowest first):', [(x['company'], x['total']) for x in td['quotes']], '| tender files:', len(td['files']))
ravi('POST', f'/api/tenders/{tn}/award', {'quote_id': td['quotes'][0]['id']}, expect=403)
po = dean('POST', f'/api/tenders/{tn}/award', {'quote_id': td['quotes'][0]['id']})['po_id']
p = acc('GET', f'/api/pos/{po}')['po']; print('PO', p['po_no'], p['company']['name'], p['total'])
acc('POST', f'/api/pos/{po}/pay', {'kind': 'advance', 'amount': 3000000, 'ref': 'NEFT123'})
acc('POST', f'/api/pos/{po}/pay', {'kind': 'final', 'amount': 99999999}, expect=400)
p = acc('GET', f'/api/pos/{po}')['po']; print('paid', p['paid'], 'balance', p['balance'])
assert len(acc('GET', '/api/notes')['notes']) >= 1
db = dean('GET', '/api/dashboard'); print('dean dashboard:', {k: db[k] for k in ['open_tasks','done_tasks','open_tenders','quotes','pos','po_value','paid']})
print('ALL OK')
