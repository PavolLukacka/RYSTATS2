import json,time,urllib.parse as u,urllib.request as r
src=open('pentest.py').read().split("s,b,_=login(g())")[0]; exec(src)
def F(path,d=None): return json.loads(r.urlopen('http://127.0.0.1:5394'+path,None if d is None else u.urlencode({'j':json.dumps(d)}).encode()).read())
def person(sub): t=json.loads(login(g(sub=sub))[1])['token']; return t,json.loads(base64.urlsafe_b64decode(t.split('.')[1]+'=='))['sub']
A,a=person('anna'); TB,b=person('boris'); C,c=person('cyril')
O={'Origin':'http://127.0.0.1:5392'}; P='/api/premium'
st=lambda t: json.loads(call(P,tok=t)[1])
import datetime as d
t0=d.date.today(); m=(t0.replace(day=1)+d.timedelta(62)).replace(day=1); e=(m+d.timedelta(31)).replace(day=1)-d.timedelta(1)
Q=f'from=BTS&nightsMin=2&nightsMax=5&start={m}&end={e}&trip=return&airlines=FR'; Y=f'{P}/year?{Q}&to=STN'; M=f'{P}/meet?{Q}&friend=STN'
x=st(None); ok('guest sees the offer, not active',(x['offered'],x['active'],x['price']['amount']),(( True,False,2.99),))
T2=f'{P}/tours?{Q}'; L=f'{P}/stays?{Q}&to=STN'
for nm,p in (('year',Y),('meet',M),('tours',T2),('stays',L)): ok('guest: '+nm,call(p)[0],401); ok('signed in without paying: '+nm,call(p,tok=A)[0],402)
q=call(Y,tok=A); ok('a refusal is not kept by the browser',q[2].get('Cache-Control'),'no-store')
for p in ('checkout','portal','confirm'): ok('guest may not '+p,call(P+'/'+p,data={})[0],401)
ok('portal without a purchase',call(P+'/portal',tok=A,data={})[0],404)
s,bd,_=call(P+'/checkout?lang=sk',tok=A,data={},head=O); ok('payment page address',(s,json.loads(bd)['url'][:28]),((200,'https://checkout.stripe.com/'),))
f=F('/state')['log'][-1][1]; print('     sent to Stripe:',f); ok('bought for the right person',(f['client_reference_id'],f['subscription_data[metadata][member]']),((a,a),)); ok('comes back to our page',f['success_url'],'http://127.0.0.1:5392/?premium={CHECKOUT_SESSION_ID}')
call(P+'/checkout',tok=C,data={},head={'Origin':'https://evil.example'}); ok('another site cannot catch the way back',F('/state')['log'][-1][1]['success_url'].startswith('http://127.0.0.1:5392/'),True)
sid=json.loads(bd)['url'].split('/')[-1]; conf=lambda t,i: call(P+'/confirm',tok=t,data={'session':i})
ok('not paid yet',conf(A,sid)[1],b'{"active":false}')
sub={'id':'sub_1','status':'active','customer':'cus_anna','metadata':{'member':a},'indexed':False}
F('/set',{'subs':[sub],'sessions':{sid:{'id':sid,'client_reference_id':a,'subscription':'sub_1'}}})
ok("someone else uses Anna's payment",conf(TB,sid)[1],b'{"active":false}')
for bad_id in ('cs_../../customers','../prices/price_test','cs_test_doesnotexist1','x'*5000,None,''): ok('made-up payment '+str(bad_id)[:24],conf(TB,bad_id)[1],b'{"active":false}')
ok('Boris is still locked out',call(Y,tok=TB)[0],402)
ok('paid',conf(A,sid)[1],b'{"active":true}'); ok('Premium on',st(A)['active'],True)
x=st(A); ok('no date from Stripe, no date shown',(x['until'],x['ending']),((None,False),))
s,bd,_=call(Y,tok=A); print('     year:',s,bd[:160]); ok('year works',s,200)
with cf.ThreadPoolExecutor(3) as ex: m1,m3,tr=ex.map(lambda p: call(p,tok=A),(M,M+',BER',T2))
for nm,x,n1 in (('two people',m1,2),('three people',m3,3)):
    z=json.loads(x[1]); print('     '+nm+':',len(z),[(v['trips'][0]['city'],v['price']) for v in z][:4]); ok(nm+': answer',(x[0],len(z)>0),((200,True),))
    ok(nm+': one trip each, same days',all(len(v['trips'])==n1 and len({(f['out']['departs'][:10],f['back']['departs'][:10]) for f in v['trips']})==1 for v in z),True)
    ok(nm+': sums and order',all(abs(sum(f['price'] for f in v['trips'])-v['price'])<.01 for v in z) and [v['price'] for v in z]==sorted(v['price'] for v in z),True)
z=json.loads(tr[1]); print('     two cities:',[([f['from'] for f in v['flights']]+[v['flights'][2]['to']],v['price']) for v in z][:4]); ok('two cities: answer',(tr[0],len(z)>0),((200,True),))
D8=lambda x: d.date.fromisoformat(x[:10])
ok('two cities: a closed round, right nights, right sum',all([f['from'] for f in v['flights']][1:]+['BTS']==[f['to'] for f in v['flights']] and all(2<=(D8(v['flights'][i+1]['out']['departs'])-D8(v['flights'][i]['out']['departs'])).days<=5 for i in (0,1)) and abs(sum(f['price'] for f in v['flights'])-v['price'])<.01 for v in z),True)
s,bd,_=call(L,tok=A); z=json.loads(bd); print('     stays:',[(f['nights'],f['price']) for f in z]); ok('stays: one per length',(s,len({f['nights'] for f in z})==len(z)>5),((200,True),))
for nm,p in (('same airport',M.replace('friend=STN','friend=BTS')),('made-up friend',M.replace('friend=STN','friend=QQQ')),('five people',M+',BER,DUB,MAN'),('tours for a year',T2.replace(str(e),str(e+d.timedelta(200)))),('a whole year at once',Y.replace(str(e),str(e+d.timedelta(200))))): ok('bad input: '+nm,call(p,tok=A)[0],400)
n0=len(F('/state')['log']); s,bd,_=call(P+'/checkout',tok=A,data={},head=O); ok('nobody pays twice: opens the subscription instead',json.loads(bd)['url'],'https://billing.stripe.com/p/session/x')
F('/set',{'subs':[{**sub,'status':'canceled'}]}); ok('an old payment after cancelling',conf(A,sid)[1],b'{"active":false}')
F('/set',{'subs':[{**sub,'metadata':{'member':c},'status':'unpaid','indexed':True}]})
EV,ev=person('eva'); FI,fi=person('filip'); items={'data':[{'current_period_end':1800000000}]}
F('/set',{'subs':[{'id':'sub_e','status':'active','customer':'cus_e','metadata':{'member':ev},'items':items},{'id':'sub_f','status':'active','customer':'cus_f','metadata':{'member':fi},'items':items,'cancel_at_period_end':True}]})
x=st(EV); ok('paid until, renews',(x['until'],x['ending']),((1800000000000,False),)); x=st(FI); ok('paid until, cancelled',(x['until'],x['ending']),((1800000000000,True),))
def mail(sub,address,**k): return json.loads(login(g(sub=sub,email=address,**k))[1])['token']   # the server runs with FREE_PREMIUM=free@example.com
G=mail('gift','Free@Example.com',email_verified=True); x=st(G); ok('free Premium by e-mail',(x['active'],x['gift'],call(Y,tok=G)[0]),((True,True,200),))
for nm,t in (('e-mail not verified',mail('fake1','free@example.com',email_verified=False)),('e-mail without a proof',mail('fake2','free@example.com')),('another e-mail',mail('fake3','xfree@example.com',email_verified=True))): ok('no free Premium: '+nm,(st(t)['active'],call(Y,tok=t)[0]),((False,402),))
n1=len(F('/state')['log']); call(P+'/checkout',tok=G,data={},head=O); ok('free Premium is never charged',len(F('/state')['log']),n1)
F('/set',{'down':True}); ok('free Premium works while Stripe is down',call(Y,tok=mail('gift2','free@example.com',email_verified=True))[0],200); F('/set',{'down':False})
F('/set',{'down':True}); D,_=person('dana'); s,bd,_=call(Y,tok=D); ok('Stripe is down: no free access, no details',(s,b'rk_' in bd or b'stripe' in bd.lower()),((502,False),)); ok('ordinary search still works then',call('/api/fares?'+Q,tok=D)[0],200); F('/set',{'down':False})
ok('starting payments is limited',[call(P+'/checkout',ip='203.0.113.77',tok=C,data={})[0] for _ in range(12)].count(429),2)
print('\nfailed:',bad)
