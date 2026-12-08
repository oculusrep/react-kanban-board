import json, re, sys
s=json.load(open(sys.argv[1]))
STAGE={'Pursuing Ownership':'9722913b-108f-4ec8-9fa6-d9ff292dedab','Not Available':'b99c2f62-d680-4304-94c4-f8383c25370c',
 'Ready to Submit':'2cb94f58-bf3e-44c7-95fa-9e60ff9e5756','Pre-Submittal':'db4daa2d-5744-442e-8ccb-804cd9aae288',
 'For Sale':'bd398418-9e01-4b3f-b92f-bf8c3f3e7f97'}  # no 'For Sale' stage -> Mike to Review
def q(v): return 'null' if v in (None,'') else "'"+str(v).replace("'","''")+"'"
def acres(t):
  m=re.fullmatch(r'\s*(\d*\.?\d+)\s*acres?\s*',t,re.I); return float(m.group(1)) if m else None
def price(t):
  t=t.strip()
  m=re.fullmatch(r'\$([\d,]+)',t)
  if m: return int(m.group(1).replace(',',''))
  m=re.fullmatch(r'\$([\d.]+)\s*million',t,re.I)
  if m: return round(float(m.group(1))*1_000_000)
  return None
rows=[]
for i,x in enumerate(s):
  nnn=x['NNN']; parcel=None; notes=[]
  if re.match(r'parcel',nnn,re.I): parcel=re.sub(r'^parcel\s*#?\s*-?\s*','',nnn,flags=re.I).strip()
  elif nnn: notes.append('Contact: '+nnn)
  a=acres(x['Size (Ac/sqft)']); p=price(x['Rent/Price'])
  if x['Size (Ac/sqft)'] and a is None: notes.append('Size: '+x['Size (Ac/sqft)'])
  if x['Rent/Price'] and p is None: notes.append('Price: '+x['Rent/Price'])
  if x['Contacts']: notes.append('Owner/Contact: '+x['Contacts'])
  if x['Notes']: notes.append('Notes: '+x['Notes'].replace('\n','; '))
  if x['Status']=='For Sale': notes.append('KML status: For Sale')
  notes.append(f"Imported from KML '{x.get("doc","")}' (last updated {x['Last Updated']})")
  st=x['State'].upper() or None
  rows.append(f"({i},{q(x['name'])},{q(x['Address'])},{q(x['City'])},{q(st)},{q(x['Zip'])},{q(x['Trade Area'])},{q(parcel)},{a if a is not None else 'null'},{p if p is not None else 'null'},{q(x['Marketing Materials'])},{q(chr(10).join(notes))},{x['lat']},{x['lng']},'{STAGE[x['Status']]}'::uuid)")
print(open(sys.argv[2]).read().replace('__VALUES__',',\n'.join(rows)))
