import sys,pathlib
base=pathlib.Path(__file__).resolve().parent
sys.path.insert(0,str(base/'lib'))
import onnxruntime as ort, numpy as np, json
from tokenizers import Tokenizer
from http.server import HTTPServer,BaseHTTPRequestHandler
tok=Tokenizer.from_file(str(base/'tokenizer.json'))
from tokenizers import Padding, Truncation
tok=tok.compile()
opts=ort.SessionOptions()
opts.intra_op_num_threads=3
model=ort.InferenceSession(str(base/'model_quantized.onnx'),opts,providers=['CPUExecutionProvider'])
def encode(texts):
 batch=tok.encode_batch(texts,padding=Padding(),truncation=Truncation(max_length=512))
 feed={x.name:np.array([getattr(t,{'input_ids':'ids','attention_mask':'attention_mask','token_type_ids':'type_ids'}[x.name]) for t in batch],dtype=np.int64) for x in model.get_inputs()}
 h=model.run(None,feed)[0]
 return (h[:,0] if h.ndim==3 else h).tolist()
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_POST(self):
  try:
   n=int(self.headers['Content-Length'])
   if not 0<n<500000:raise ValueError()
   batch=json.loads(self.rfile.read(n))['input']
   if not 0<len(batch)<=32:raise ValueError()
   data=json.dumps({'data':[{'index':i,'embedding':v} for i,v in enumerate(encode(batch))]}).encode()
  except Exception:return self.send_error(400)
  self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
if __name__=='__main__':
 print('BGE dimension',len(encode(['刻字'])[0]),flush=True)
 HTTPServer(('127.0.0.1',int(sys.argv[1]) if len(sys.argv)>1 else 18761),Handler).serve_forever()

