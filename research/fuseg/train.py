"""Research only. Fit on FUSeg train. Never opens Drive or validation masks."""
import argparse, hashlib, io, json, zipfile
from pathlib import Path
import numpy as np
from PIL import Image
from sklearn.ensemble import HistGradientBoostingClassifier

REV = '763685875a8e2f633b17541d4fb31d374a20e47b'
ROOT = f'wound-segmentation-{REV}/data/Foot Ulcer Segmentation Challenge/'
N = 128

def pairs(archive, split):
    paths = sorted(p for p in archive.namelist() if p.startswith(ROOT+split+'/images/') and p.endswith('.png'))
    if split not in ('train','validation') or len(paths) != (810 if split=='train' else 200):
        raise ValueError("Unexpected archive layout.")
    for p in paths:
        img = archive.read(p)
        label = archive.read(p.replace('/images/','/labels/'))
        yield img,label

def local_mean(v, k):
    integral = np.pad(v.cumsum(0).cumsum(1), ((1,0),(1,0),(0,0)))
    lo = np.maximum(0, np.arange(N)-k)
    hi = np.minimum(N,np.arange(N)+k+1)
    v = (integral[hi[:,None],hi]-integral[hi[:,None],lo]
         -integral[lo[:,None],hi]+integral[lo[:,None],lo])
    return v/np.outer(hi-lo,hi-lo)[:,:,None]

def features(grid):
    rgb=grid.astype(float)
    r,g,b=rgb.transpose(2,0,1)
    lum=(r+2*g+b)*0.25
    chroma=r-g
    s=np.maximum(1,r+g+b)
    y,x=np.mgrid[0:N,0:N]
    base=[r,g,b,r/s,g/s,lum,chroma,g-b,b-r,np.hypot(x+.5-N/2,y+.5-N/2)/N]
    stack=np.stack([r,g,b,lum**2,chroma**2],axis=-1)
    for k in (2,6,14,25):
        mr,mg,mb,ml2,mc2=local_mean(stack,k).transpose(2,0,1)
        ml=(mr+2*mg+mb)*.25
        mc=mr-mg
        base.extend((mr,mg,mb,mc,lum-ml,chroma-mc,np.sqrt(np.maximum(0,ml2-ml*ml)),np.sqrt(np.maximum(0,mc2-mc*mc))))
    return np.stack(base,axis=-1).astype('float32')

def train(path,dest):
    rng=np.random.default_rng(20261227)
    X,Y,seen=[],[],set()
    with zipfile.ZipFile(path) as f:
        for raw,mask in pairs(f,'train'):
            rgb=np.asarray(Image.open(io.BytesIO(raw)).convert('RGB'))
            y=np.asarray(Image.open(io.BytesIO(mask)).convert('L'))
            assert rgb.shape==(512,512,3) and y.shape==(512,512)
            signature=hashlib.sha256(rgb.tobytes()).digest()
            if signature in seen: continue
            seen.add(signature)
            grid=rgb.reshape(N,4,N,4,3).mean((1,3))
            target=y.reshape(N,4,N,4).mean((1,3))>=127.5
            ix=rng.choice(N*N,1024,replace=False)
            X.append(features(grid).reshape(N*N,-1)[ix])
            Y.append(target.ravel()[ix])
    x,y=np.concatenate(X),np.concatenate(Y)
    model=HistGradientBoostingClassifier(learning_rate=.12,max_iter=90,max_leaf_nodes=18,
        min_samples_leaf=90,l2_regularization=3,early_stopping=False,random_state=42,class_weight={True:3,False:1})
    model.fit(x,y)
    trees=[]
    for stage in model._predictors:
        nodes=stage[0].nodes
        trees.append([round(float(n['value']),7) if n['is_leaf'] else
                      [int(n['feature_idx']),round(float(n['num_threshold']),8),int(n['left']),int(n['right'])] for n in nodes])
    weights={'bias':float(model._baseline_prediction.ravel()[0]),'trees':trees}
    dest.write_text('// FUSeg train only. Rebuild via research/fuseg/train.py.\nexport default '+
                    json.dumps(weights,separators=(',',':'),allow_nan=False)+';\n',encoding='utf8')
    print('Images',len(seen),'Sampled pixels',len(y),'positive',int(y.sum()),'trees',len(trees))
    print('Model SHA-256',hashlib.sha256(dest.read_bytes()).hexdigest())

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('archive',type=Path)
    ap.add_argument('output',type=Path)
    args=ap.parse_args()
    train(args.archive,args.output)
