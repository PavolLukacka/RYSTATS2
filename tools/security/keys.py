import json,base64
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization as s
import os
os.makedirs('stand',exist_ok=True)
b=lambda n:base64.urlsafe_b64encode(n.to_bytes((n.bit_length()+7)//8,'big')).rstrip(b'=').decode()
for n in ('good','evil'):
    k=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    open(n+'.pem','wb').write(k.private_bytes(s.Encoding.PEM,s.PrivateFormat.PKCS8,s.NoEncryption()))
    if n=='good':
        u=k.public_key().public_numbers(); json.dump({'keys':[{'kty':'RSA','alg':'RS256','use':'sig','kid':'k1','n':b(u.n),'e':b(u.e)}]},open('stand/certs','w'))
