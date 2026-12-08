import sys, json, xml.etree.ElementTree as ET
ns={'k':'http://www.opengis.net/kml/2.2'}
root=ET.parse(sys.argv[1]).getroot()
out=[]
doc=root.find('k:Document/k:name',ns).text.strip()
for f in root.iter('{%s}Folder'%ns['k']):
  fn=f.find('k:name',ns).text
  for p in f.findall('k:Placemark',ns):
    d={'doc':doc,'folder':fn,'name':(p.find('k:name',ns).text or '').strip()}
    for x in p.iter('{%s}Data'%ns['k']):
      v=x.find('k:value',ns); d[x.get('name')]=(v.text or '').strip() if v is not None else ''
    c=p.find('.//k:coordinates',ns).text.strip().split(',')
    d['lng'],d['lat']=float(c[0]),float(c[1])
    out.append(d)
json.dump(out,open(sys.argv[2],'w'),indent=1)
