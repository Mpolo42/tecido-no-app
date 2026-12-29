# Tecido-NO | Modelo experimental de contorno com FUSeg

## Uso e limites

O modelo sugere um polígono bidimensional para revisão pela equipe. Na prévia da captura, pode indicar que há mais de uma região candidata ou que não encontrou uma borda. O cálculo ocorre localmente no navegador. O profissional deve conferir a sugestão e corrigi-la ou descartá-la. Uma medida em cm² exige também uma escala física conferida.

Este modelo não determina o grau de Wagner, a profundidade, a presença de infecção nem a evolução clínica. A avaliação abaixo mede a sobreposição espacial de polígonos em fotos isoladas. Ela não mede o desempenho de séries temporais, a qualidade da correção manual ou a precisão de medidas físicas.

## Origem e atribuição

- [Foot Ulcer Segmentation Challenge, FUSeg 2021](https://github.com/uwm-bigdata/wound-segmentation/tree/763685875a8e2f633b17541d4fb31d374a20e47b/data/Foot%20Ulcer%20Segmentation%20Challenge), publicado pelo grupo **uwm-bigdata** no repositório `wound-segmentation`. Revisão usada em todos os passos abaixo, `763685875a8e2f633b17541d4fb31d374a20e47b`.
- Os [créditos do projeto original](https://github.com/uwm-bigdata/wound-segmentation/blob/763685875a8e2f633b17541d4fb31d374a20e47b/README.md) atribuem ao **AZH Wound and Vascular Center** o fornecimento dos dados e a colaboração nas anotações. O projeto cita [Wang et al., *Fully Automatic Wound Segmentation with Deep Convolutional Neural Networks*, Scientific Reports, 2020](https://doi.org/10.1038/s41598-020-78799-w). O Tecido-NO treinou seu próprio classificador de árvores.
- A disponibilidade pública dos arquivos não esclarece por si só as permissões de uso ou redistribuição. Confira os termos aplicáveis com os responsáveis antes de reutilizar os dados ou publicar artefatos derivados. Mantenha o arquivo de dados, fotografias e máscaras fora do Git.

## Como o modelo funciona

O [treino](train.py) usa exclusivamente a divisão `train`. As fotos têm 512 × 512 pixels. Cada bloco de 4 × 4 produz uma célula da grade de 128 × 128 pela média RGB. A célula é positiva se o valor médio da máscara em tons de cinza for pelo menos 127,5. A amostragem seleciona 1.024 células por imagem sem reposição, com semente 20261227.

São 42 características por célula. As dez primeiras descrevem cor, luminosidade, diferenças de canais e distância ao centro. As demais descrevem a vizinhança em quatro raios de 2, 6, 14 e 25 células. O `HistGradientBoostingClassifier` usa 90 árvores, até 18 folhas por árvore, peso triplo para positivos e semente 42. O arquivo [segmentWeights.js](../../src/lib/segmentWeights.js) contém o intercepto e as árvores exportadas.

Na [inferência](../../src/lib/segmentModel.js), a entrada é uma imagem RGBA opaca, com lado menor de pelo menos 160 pixels e lado maior de até 800 pixels. O algoritmo aplica uma votação em vizinhança 3 × 3, agrupa regiões conectadas e verifica tamanho, bordas, intensidade do sinal e geometria. Pode recusar a imagem. Os limiares experimentais não representam confiança clínica. O editor também permite indicar um ponto interior. A avaliação abaixo usou a sugestão automática sem ponto indicado.

## Validação pública

O treino começou com 810 arquivos. Eliminamos 17 repetições pelos pixels RGB decodificados, restando **793 imagens e 812.032 células de treino**. Dos 200 arquivos de validação, sete repetiam pixels do treino e um repetia outra foto de validação. Restaram 192 imagens. A remoção de duplicatas exatas não exclui fotos semelhantes ou recodificadas e não comprova separação por paciente.

A implementação JavaScript sugeriu contorno em **135 de 192 imagens (70,3%)**. Houve 57 recusas, das quais 27 por sinal insuficiente, 26 por múltiplas regiões e quatro por geometria irregular. Não houve proposta nas cinco fotos com máscara de referência vazia.

| Imagens avaliadas | Quantidade | Dice médio | IoU média |
|---|---:|---:|---:|
| Todas, inclusive recusas | 192 | 0,4339 | 0,3546 |
| Apenas referências não vazias, inclusive recusas | 187 | 0,4455 | Não calculada |
| Somente fotos com proposta | 135 | 0,6171 | 0,5043 |

O [avaliador](evaluate.py) executa o código do aplicativo em Node.js, converte cada polígono em uma máscara pelos centros dos pixels e compara com a referência binária de 512 × 512. Dice é duas vezes a interseção dividida pela soma das áreas. IoU é a interseção dividida pela união. Calculamos a média por foto, com valor zero nas recusas, inclusive quando as duas máscaras estão vazias. Essa convenção afeta a média geral.

Nas 135 propostas, a mediana de Dice foi 0,6887. Houve 37 com Dice abaixo de 0,50 e 44 com Dice de pelo menos 0,80. Esses cortes descrevem a distribuição, sem estabelecer aceitabilidade clínica. A média condicional exclui as recusas e deve ser lida junto com a cobertura e a média geral.

A divisão utilizada é de validação pública. Não há aqui resultado de teste clínico independente ou análise por paciente, tom de pele, câmera ou local de atendimento. Mudanças de iluminação, compressão, desenho da máscara e enquadramento podem afetar os resultados. Imagens retangulares são mapeadas para uma grade quadrada, o que muda as proporções das vizinhanças usadas no treino. É preciso verificar os contornos em uma amostra independente antes de orientar qualquer uso clínico.

## Reprodução local

Executamos em Windows com Python 3.12.14, Pillow 13.0.0, NumPy 2.3.5, scikit-learn 1.7.2 e Node.js 24.16.0. Use o [ZIP da revisão indicada](https://github.com/uwm-bigdata/wound-segmentation/archive/763685875a8e2f633b17541d4fb31d374a20e47b.zip) se estiver autorizado. Guarde-o fora do repositório sem alterar sua estrutura. O arquivo usado tinha SHA-256 `090f550bdb611edab5a2111fb70581d284c1db25d007df496ac143c27641c377`. Um reempacotamento pode alterar esse hash.

No PowerShell, a partir da raiz do projeto, ajuste os caminhos da cópia de trabalho e dos dados. Use uma cópia isolada para treinar novamente.

```powershell
$dados = 'D:\pesquisa\fuseg.zip'
$ambiente = 'D:\pesquisa\venv-fuseg'
python -m venv $ambiente
$python = Join-Path $ambiente 'Scripts\python.exe'
& $python -m pip install -r research/fuseg/requirements.txt
& $python -B research/fuseg/train.py $dados 'D:\pesquisa\segmentWeights.js'
& $python -B research/fuseg/evaluate.py $dados
```

**Qual arquivo é avaliado?** O último comando usa os pesos de `src/lib/segmentWeights.js` da cópia de trabalho. Para avaliar o novo treino, coloque a exportação gerada nesse caminho apenas na cópia isolada antes de rodar o avaliador. O relatório agregado sai no terminal. O avaliador depende da função de rasterização em [research/segmentation/train.py](../segmentation/train.py).

A exportação de referência tem SHA-256 `d1d5b4f929532b8ba9f61fa62d78f725f5987540eff9bb61a79e0a9926f49fbf` com quebras de linha LF. Normalize CRLF para LF antes de comparar o conteúdo entre plataformas. As bibliotecas numéricas, o hardware e a versão do scikit-learn podem afetar a reprodução. O exportador lê estruturas internas da versão fixada. Revalide a exportação e os polígonos se houver qualquer mudança de dependências.
