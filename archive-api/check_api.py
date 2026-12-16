#!/usr/bin/env python3
"""Verify the deployed public read-only archive before changing the frontend."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
import re
from pathlib import Path
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request

ORIGIN = "https://vasilisab.github.io"
USER_AGENT = "PhotoArchiveVerifier/1.0 (+https://github.com/VasilisaB/baton)"


def initial_catalogue(request, url):
    # A newly registered workers.dev hostname can lag the successful upload.
    # Retry only connection setup; HTTP errors and failed content checks still fail.
    for attempt in range(6):
        try:
            return request(url)
        except urllib.error.URLError:
            if attempt == 5:
                raise
            print("Waiting for the new API address to become reachable ("+str(attempt+1)+"/5)...",flush=True)
            time.sleep(min(2 ** attempt,10))


def deployed_catalogue(request, base, expected_revision):
    # Deployment can briefly serve the previous Worker version. Use a distinct
    # URL on each attempt so its 60-second catalogue cache cannot pin that version.
    for attempt in range(7):
        query = urllib.parse.urlencode({"publication": expected_revision, "check": attempt})
        result = initial_catalogue(request, base + "/catalogue.json?" + query)
        status, headers, body = result
        if status != 200:
            return result
        value = json.loads(body)
        if value.get("revision") == expected_revision:
            return result
        if attempt == 6:
            raise AssertionError("Expected publication did not become active; received revision " + repr(value.get("revision")))
        print("Waiting for the deployed publication revision (" + str(attempt + 1) + "/6)...", flush=True)
        time.sleep(min(2 ** attempt, 10))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("ARCHIVE_API_URL"))
    parser.add_argument("--publication", type=Path, required=True)
    args = parser.parse_args()
    base = (args.url or "").rstrip("/")
    parsed = urllib.parse.urlsplit(base)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        raise ValueError("An HTTPS Worker origin is required.")
    expected = json.loads(args.publication.read_text())
    source_revision = expected['revision']
    policy = json.loads(Path(__file__).with_name('exclusions.json').read_text())
    blocked_originals, blocked_previews = set(policy['originalSha256']), set(policy['largePreviewSha256'])
    withdrawn = [asset for asset in expected['assets'] if asset['media']['original']['sha256'] in blocked_originals or asset['media']['large']['sha256'] in blocked_previews or
                 (policy.get('excludeAllGrossCameraPhotos') and re.fullmatch(r'Gro(?:ß|ss) \(DSC\d{5}\)\.(?:jpg|jpeg)',asset['filename'],re.IGNORECASE))]
    expected['assets'] = [asset for asset in expected['assets'] if asset not in withdrawn]
    if withdrawn:
        expected['revision'] += '-' + policy['revision']
    expected_by_id = {asset["id"]:asset for asset in expected["assets"]}

    def request(url, method="GET", headers=None, limit=5_000_000):
        if urllib.parse.urlsplit(url)[:2] != parsed[:2]:
            raise ValueError("Public media URL points to an unexpected origin.")
        req = urllib.request.Request(url,method=method,headers={"Origin":ORIGIN,"User-Agent":USER_AGENT,**(headers or {})})
        try:
            reply = urllib.request.urlopen(req,timeout=30)
        except urllib.error.HTTPError as error:
            reply = error
        with reply:
            if urllib.parse.urlsplit(reply.geturl())[:2] != parsed[:2]:
                raise ValueError("Public API unexpectedly redirected to another origin.")
            body = reply.read(limit+1)
            if len(body)>limit: raise ValueError("Response exceeded its expected size.")
            return reply.status,reply.headers,body

    status,headers,body = deployed_catalogue(request,base,expected["revision"])
    if status != 200:
        print("Public catalogue error response: HTTP "+str(status)+", server="+str(headers.get("Server"))+", type="+str(headers.get("Content-Type"))+", cf-ray="+str(headers.get("CF-Ray")),flush=True)
        print("Public error text: "+body[:500].decode("utf-8","replace").replace("\n"," "),flush=True)
    assert status==200, "Catalogue status: "+str(status)
    assert headers.get("Access-Control-Allow-Origin")==ORIGIN, "Catalogue CORS: "+repr(headers.get("Access-Control-Allow-Origin"))
    assert headers.get_content_type()=="application/json"
    catalogue = json.loads(body)
    print("Public catalogue received; validating all records and media...",flush=True)
    assert catalogue["isSample"] is False and catalogue["revision"]==expected["revision"]
    assets = catalogue["assets"]
    assert len(assets)==len(expected_by_id) and {asset["id"] for asset in assets}==set(expected_by_id)
    assert not any(key in body.decode() for key in ('"relativePath"','"b2"','"sha256"','"sourceMtimeNs"','"importPlanId"','"previousRevisions"','pilot/'))
    assert not {asset['id'] for asset in withdrawn} & {asset['id'] for asset in assets}
    tasks = []
    for asset in assets:
        item = expected_by_id[asset["id"]]
        for field in ("filename","width","height","capturedAt"): assert asset[field]==item[field]
        assert asset["bytes"]==item["media"]["original"]["bytes"]
        for field,kind in (("previewUrl","preview"),("largePreviewUrl","large"),("originalUrl","original")):
            wanted = base+"/r/"+expected["revision"]+"/media/"+asset["id"]+"/"+kind
            assert asset[field]==wanted
            tasks.append((wanted,kind,item["media"][kind]))
    def head(task):
        url,kind,record = task
        status,h,body = request(url,"HEAD")
        # A media request can reach an older isolate during rollout even after
        # another isolate has returned the new catalogue. Keep this bounded;
        # permanently missing retained objects still fail verification.
        for delay in (1,2,4):
            if status != 404: break
            time.sleep(delay)
            status,h,body = request(url,"HEAD")
        assert status==200 and body==b"" and h.get("Access-Control-Allow-Origin")==ORIGIN, (
            'Media HEAD failed: '+url+' status='+str(status)+' cors='+repr(h.get('Access-Control-Allow-Origin'))+
            ' type='+repr(h.get('Content-Type'))+' cf-ray='+repr(h.get('CF-Ray')))
        assert int(h["Content-Length"])==record["bytes"] and h["ETag"]==record["etag"]
        assert h.get_content_type()==("image/jpeg" if kind=="original" else "image/webp")
        assert h.get("Accept-Ranges")=="bytes"
        if kind=="original": assert h.get("Content-Disposition","").startswith("attachment;")
    with ThreadPoolExecutor(max_workers=8) as executor:
        jobs = [executor.submit(head,task) for task in tasks]
        for count,job in enumerate(as_completed(jobs),1):
            job.result()
            if count%60==0:print(str(count)+"/"+str(len(tasks))+" public media HEAD checks passed.",flush=True)
    denied_urls = [base+'/r/'+revision+'/media/'+asset['id']+'/'+kind for asset in withdrawn
                  for revision in set([source_revision,expected['revision'],*asset.get('previousRevisions',[]),*[source_revision+'-'+x for x in policy.get('previousPolicyRevisions',[])]])
                  for kind in ('thumb','preview','large','original')]
    def denied(url):
        assert request(url,'HEAD')[0]==404, 'Withdrawn media remains accessible'
    with ThreadPoolExecutor(max_workers=8) as executor:
        for result in executor.map(denied,denied_urls): pass
    print(str(len(withdrawn))+' withdrawn photos blocked across '+str(len(denied_urls))+' current/previous media routes.',flush=True)
    first = assets[0]; record = expected_by_id[first["id"]]["media"]["original"]
    end = min(record["bytes"],64)-1
    status,h,part = request(first["originalUrl"],headers={"Range":"bytes=0-"+str(end)},limit=64)
    assert status==206 and len(part)==end+1 and h["Content-Range"]=="bytes 0-"+str(end)+"/"+str(record["bytes"])
    status,h,_ = request(first["originalUrl"],headers={"Range":"bytes="+str(record["bytes"])+"-"})
    assert status==416 and h["Content-Range"]=="bytes */"+str(record["bytes"])
    status,h,_ = request(first["originalUrl"],headers={"If-None-Match":record["etag"]})
    assert status==304
    # One unchanged original and gallery preview per completed import, not only the old pilot.
    samples = {}
    for asset in assets:
        item = expected_by_id[asset["id"]]
        samples.setdefault(item.get("importPlanId",expected["planId"]),asset)
    for asset in samples.values():
        for field,kind in (("originalUrl","original"),("previewUrl","preview")):
            item = expected_by_id[asset["id"]]["media"][kind]
            status,h,body = request(asset[field],limit=item["bytes"])
            assert status==200 and len(body)==item["bytes"] and hashlib.sha256(body).hexdigest()==item["sha256"]
    retained = next((item for item in expected["assets"] if item.get("previousRevisions")),None)
    if retained:
        previous = retained["previousRevisions"][0]
        old_url = base+"/r/"+previous+"/media/"+retained["id"]+"/original"
        status,h,_ = request(old_url,"HEAD")
        assert status==200 and h["ETag"]==retained["media"]["original"]["etag"]
        added = next((item for item in expected["assets"] if previous not in item.get("previousRevisions",[])),None)
        if added:
            assert request(base+"/r/"+previous+"/media/"+added["id"]+"/original","HEAD")[0]==404
    assert request(base+"/catalogue.json","POST")[0]==405
    assert request(base+"/archive-private/secret")[0]==404
    status,h,_ = request(base+"/catalogue.json","OPTIONS")
    assert status==204 and "POST" not in h.get("Access-Control-Allow-Methods","")
    result = {"passed":True,"catalogueUrl":base+"/catalogue.json","assetCount":len(assets),"revision":expected["revision"]}
    print("API CHECK PASSED: "+str(len(assets))+" photos; catalogue, CORS, all media headers, original bytes and Range verified.",flush=True)
    print("Verified catalogue URL: "+result["catalogueUrl"],flush=True)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary,"a") as output:output.write("\nArchive API verified: "+str(len(assets))+" photos.\n\nCatalogue: "+result["catalogueUrl"]+"\n")
    return 0


if __name__=="__main__":
    try:raise SystemExit(main())
    except Exception as error:
        print("API CHECK FAILED ("+type(error).__name__+"). Do not switch the frontend; review or roll back this publication.",flush=True)
        # This checker uses only public unauthenticated URLs; show the failing line.
        traceback.print_exc()
        raise SystemExit(1)
