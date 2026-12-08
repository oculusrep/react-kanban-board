import sys, xml.etree.ElementTree as ET
ns={'k':'http://www.opengis.net/kml/2.2'}
root=ET.parse(sys.argv[1]).getroot()
pm={p.find('k:name',ns).text.strip():p for p in root.iter('{%s}Placemark'%ns['k'])}
# name prefix -> (property_name, address, city, owner, parcel, acres, price, zoning, extra note)
E=[
 ('Point 1-', '7901 Veterans Pkwy','7901 Veterans Pkwy','Columbus','7901 Veterans Parkway LLC','073 021 006A',2.4,2300000,'C',''),
 ('Point 2-', '8301 Veterans Pkwy','8301 Veterans Pkwy','Columbus','SB Veterans LLC','079 001-044',7.98,None,'C','Gas/C-store use not permitted per Scott Boyce (Woodruff Real Estate).'),
 ('Point 3-', '5018 Woodruff Farm Rd','5018 Woodruff Farm Rd','Columbus','Waddell FP LLP','099 022 004',31,3357000,'R',''),
 ('Point 4 ', 'Hwy 315 off I-185','Hwy 315','Columbus','Alexander Brothers','032 031',None,None,None,''),
 ('Point 5-', '6395 Psalmond Rd','6395 Psalmond Rd','Columbus','District 6 Properties LLC','120 001 034',3.05,2685000,'C','Needs Special Use permit for gas/c-store.'),
 ('Point 6 ', '5710 Whittlesey Blvd','5710 Whittlesey Blvd','Columbus','Sons Mini Real Estate LLC','072 016 016',1.48,None,'C','Not available - developed (Raising Canes, Jim n Nicks, Dave n Busters).'),
 ('Point 7-', 'Used Car Lot on Whittlesey Blvd','Whittlesey Blvd & Moon Rd','Columbus',None,None,None,None,None,''),
 ('Point 8-', '6850 Mt Zion Rd','6850 Mt Zion Rd','Morrow','Landnation LLP','12109C C001',None,None,None,''),
 ('Point 9-', 'Mundy Mill Pkwy','0 Mundy Mill Rd','Oakwood','Butler Property LLC','08043 000078',17.06,None,'C',''),
 ('Point 10-','5211 Lanier Islands Pkwy','5211 Lanier Islands Pkwy','Flowery Branch','Peoples Bank & Trust','08169 003049',1.74,2000000,'C','City of Buford will not allow gas on the parcel.'),
 ('Point 11-','5944 Spout Springs Rd','5944 Spout Springs Rd','Flowery Branch','Steven Rex Lawson','150046 000123',3.03,None,'C',''),
 ('Point 12 ','Hwy 20 McDonough Outparcel','Hwy 20','McDonough','Westridge Outparcel Station LLC','076-01007010',1.89,None,'C-3','Ground lease only (landlord will not sell); marketed by Phillips Edison (Jamie Pearson).'),
 ('Point 13 ','4950 Atlanta Hwy','4950 Atlanta Hwy','Athens','Transclarke Properties LLC','044 017',3.5,None,'C-3','Not available - under contract, closing January 2027.'),
]
def q(v): return 'null' if v in (None,'') else "'"+str(v).replace("'","''")+"'"
rows=[]
for i,(pre,name,addr,city,owner,parcel,ac,pr,zone,extra) in enumerate(E):
  [p]=[v for k,v in pm.items() if k.startswith(pre) and 'Outline' not in k]
  desc=' '.join((p.find('k:description',ns).text or '').split())
  lng,lat=map(float,p.find('.//k:coordinates',ns).text.strip().split(',')[:2])
  notes='\n'.join(x for x in [f'Zoning: {zone}' if zone else '', extra, 'KML notes: '+desc, "Imported from KML 'Potential 7-Eleven GA Sites'"] if x)
  rows.append(f"({i},{q(name)},{q(addr)},{q(city)},'GA',null,null,{q(parcel)},{ac if ac else 'null'},{pr if pr else 'null'},null,{q(notes)},{lat},{lng},'db4daa2d-5744-442e-8ccb-804cd9aae288'::uuid,{q(owner)})")
t=open(sys.argv[2]).read()
t=t.replace('stage uuid)','stage uuid, owner text)').replace('insert into property (id, property_name,','insert into property (id, landlord, property_name,').replace('select ins.pid, k.name,','select ins.pid, k.owner, k.name,')
print(t.replace('__VALUES__',',\n'.join(rows)))
