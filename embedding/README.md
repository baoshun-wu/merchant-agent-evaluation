# 本地中文向量服务

使用 Python 3.14，在本目录以独立虚拟环境安装依赖。

~~~sh
python -m pip install onnxruntime==1.32.0 tokenizers==1.0.1 numpy==2.6.0
~~~

从 [Xenova/bge-small-zh-v1.5](https://huggingface.co/Xenova/bge-small-zh-v1.5) 获取 tokenizer.json 与 onnx/model_quantized.onnx，均直接放在本目录，运行 python embed.py。服务仅监听 127.0.0.1:18761。权重没有提交。

在另一个终端进入 agent-ts，安装 npm 依赖后执行 node lab/dense.mjs --bge。实验结束后可用 Ctrl+C 停止本地向量服务。
