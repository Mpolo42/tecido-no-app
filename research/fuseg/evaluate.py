"""Validate the actual JS polygons using the public split, excluding training duplicates."""
import io, json, subprocess, sys, hashlib
from pathlib import Path
from zipfile import ZipFile
import numpy as np
from PIL import Image
from train import pairs
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from segmentation.train import raster

def main(path):
    def rgb(raw):
        return Image.open(io.BytesIO(raw)).convert('RGB')
    def sig(img):
        return hashlib.sha256(img.tobytes()).digest()
    def metrics(points, mask):
        a = np.zeros((512,512), dtype=bool)
        if points:
            a = raster({'points':[(p['x'],p['y']) for p in points], 'largura':512, 'altura':512},512,512)
        b = np.asarray(Image.open(io.BytesIO(mask)).convert('L'))>=128
        assert b.shape==a.shape
        match=(a&b).sum()
        return [float(2*match/max(1,a.sum()+b.sum())),float(match/max(1,(a|b).sum())),int(b.sum()),int(a.sum())]
    node = """
    import {proposeContour} from './src/lib/segmentModel.js';
    import {createInterface} from 'node:readline';
    for await(const row of createInterface({input:process.stdin})){
      const data=new Uint8ClampedArray(Buffer.from(row,'base64'));
      const result=proposeContour({width:512,height:512,data});
      console.log(JSON.stringify(result));
    }
    """
    import base64,collections
    reasons=collections.Counter()
    with ZipFile(path) as f:
        train={sig(rgb(a)) for a,_ in pairs(f,'train')}
        live=set()
        rows=[]
        skipped=0
        with subprocess.Popen(['node','--input-type=module','-e',node],cwd=Path(__file__).resolve().parents[2],
                              stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as proc:
            for raw,mask in pairs(f,'validation'):
                image=rgb(raw)
                digest=sig(image)
                if digest in train:
                    skipped+=1
                    continue
                if digest in live: continue
                live.add(digest)
                proc.stdin.write(base64.b64encode(image.convert('RGBA').tobytes()).decode('ascii')+'\n')
                proc.stdin.flush()
                result=json.loads(proc.stdout.readline())
                reasons[result.get('issue','proposed')]+=1
                rows.append(metrics(result.get('points'),mask))
            proc.stdin.close()
            assert proc.wait(timeout=30)==0
    data=np.array(rows)
    accepted=data[data[:,3]>0]
    nonempty=data[data[:,2]>0]
    if not len(nonempty):
        raise ValueError("No positive reference masks.")
    print(json.dumps(dict(train=len(train),repeatTrain=810-len(train),overlap=skipped,duplicates=200-skipped-len(rows),
                          validation=len(rows),empty=int((data[:,2]==0).sum()),outcomes=reasons,
                          proposedEmpty=int((accepted[:,2]==0).sum()),positiveDice=float(nonempty[:,0].mean()),
                          meanDice=float(data[:,0].mean()),meanIoU=float(data[:,1].mean()),
                          conditionalDice=float(accepted[:,0].mean()) if len(accepted) else None,
                          medianDice=float(np.median(accepted[:,0])) if len(accepted) else None,
                          belowHalf=int((accepted[:,0]<.5).sum()),above80=int((accepted[:,0]>=.8).sum()),
                          conditionalIoU=float(accepted[:,1].mean()) if len(accepted) else None),indent=2,allow_nan=False))

if __name__=='__main__':
    main(sys.argv[1])
