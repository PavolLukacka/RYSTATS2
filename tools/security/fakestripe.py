import http.server,json,urllib.parse as u
S={'subs':[],'sessions':{},'log':[],'down':False}
class H(http.server.BaseHTTPRequestHandler):
    def out(s,c,o): b=json.dumps(o).encode(); s.send_response(c); s.send_header('Content-Type','application/json'); s.send_header('Content-Length',str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s):
        p=u.urlparse(s.path); q=dict(u.parse_qsl(p.query))
        if p.path=='/state': return s.out(200,S)
        if S['down']: return s.out(500,{})
        if s.headers.get('Authorization')!='Bearer rk_test_standin': return s.out(401,{})
        if p.path=='/v1/subscriptions/search':
            who=q['query'].split("'")[3]; return s.out(200,{'data':[x for x in S['subs'] if x['metadata'].get('member')==who and x.get('indexed',True)]})
        if p.path.startswith('/v1/checkout/sessions/'):
            x=S['sessions'].get(p.path.split('/')[-1]); return s.out(200,{**x,'subscription':next((k for k in S['subs'] if k['id']==x['subscription']),None)}) if x else s.out(404,{})
        if p.path=='/v1/prices/price_test': return s.out(200,{'unit_amount':299,'currency':'eur','recurring':{'interval':'month'}})
        s.out(404,{})
    def do_POST(s):
        d=dict(u.parse_qsl(s.rfile.read(int(s.headers.get('Content-Length') or 0)).decode())); p=s.path
        if p=='/set': S.update(json.loads(d['j'])); return s.out(200,{})
        S['log'].append([p,d]); 
        if S['down']: return s.out(500,{})
        if p=='/v1/checkout/sessions':
            i='cs_test_%08d'%len(S['log']); S['sessions'][i]={'id':i,'client_reference_id':d['client_reference_id'],'subscription':None}; return s.out(200,{'id':i,'url':'https://checkout.stripe.com/c/pay/'+i})
        if p=='/v1/billing_portal/sessions': return s.out(200,{'url':'https://billing.stripe.com/p/session/x'})
        s.out(404,{})
    def log_message(*a): pass
http.server.ThreadingHTTPServer(('127.0.0.1',5394),H).serve_forever()
