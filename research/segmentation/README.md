# Segmentação supervisionada para pesquisa local

Este programa aprende a separar os pixels de uma região delimitada pela equipe do restante da fotografia. A saída é uma máscara experimental. O treino usa imagens RGB e contornos revisados. Grau de Wagner, nomes de pastas, data de envio ao Drive e sugestões automáticas sem revisão são insuficientes como rótulos de segmentação.

O programa não acessa o Drive, o Supabase ou o site. A execução não altera a aplicação nem publica pesos. Uma sugestão de contorno ou um resultado em imagens sintéticas não estabelece desempenho em pacientes. Este ensaio não classifica gravidade, infecção ou evolução clínica.

## Ambiente

Use Python 3.12 em um ambiente isolado com as dependências de `requirements.txt`. A partir de `research/segmentation`, rode os testes sintéticos locais.

```sh
python -m pip install -r requirements.txt
python -B -m unittest -v
```

## Preparar dados revisados

1. Em uma pasta restrita **fora de repositórios Git**, separe cópias autorizadas, sem identificadores visíveis, com nomes como `I0001.jpg`. Remova metadados pessoais, aplique a orientação e finalize eventuais conversões antes de anotar. Aceitamos JPEG ou PNG RGB opaco, uma imagem por código, até 40 megapixels e 60 MiB. O lado menor precisa ter pelo menos 160 pixels após limitar o lado maior a 800.
2. Vincule cada imagem à pessoa, lesão, visita e data de captura confirmadas. Reserve códigos exclusivos na pesquisa. Uma pessoa pode ter várias lesões. Uma lesão pode ter várias visitas. Cada visita aponta para uma única lesão e uma data. Vários ângulos da mesma visita podem compartilhar o código de visita. Os códigos não podem conter nomes ou números de prontuário.
3. Peça a dois revisores habilitados que verifiquem a imagem e a delimitação de maneira independente. Resolva divergências e obtenha aprovação de ambos para a versão final. Registre as evidências de aprovação em ambiente protegido. O programa verifica os campos e a distinção dos códigos declarados. Não autentica os profissionais. Confirmações de uma só pessoa no aplicativo não satisfazem esse requisito.
4. Selecione uma lesão por foto. Registre o polígono simples com 3 a 256 pontos da imagem orientada, em coordenadas de borda de 0 até a largura e de 0 até a altura. Use a mesma convenção do editor profissional. Confira a correspondência com a cópia anotada por suas dimensões e SHA-256. Imagens impossíveis de delimitar devem permanecer em uma fila separada para análise das exclusões.
5. Antes do ajuste, distribua pacientes entre `treino`, `validacao` e `teste`. Todas as lesões e visitas da mesma pessoa pertencem a um único grupo. Mantenha a distribuição fixa entre experimentos. O programa exige os três grupos, bloqueia códigos repetidos ou incompatíveis e detecta pixels idênticos antes e depois do redimensionamento. Ainda é preciso conferir recompressões, imagens quase iguais e eventuais códigos diferentes da mesma pessoa.
6. Crie `manifesto.jsonl` em UTF-8 ao lado das imagens. Cada linha deve conter um objeto JSON completo, sem campos extras. O procedimento interrompe o lote em caso de erro, sem descartar exemplos silenciosamente. Corrija o manifesto antes de tentar de novo.

Exemplo de **uma linha fictícia** para documentar os campos. Substitua o texto do hash pelos 64 caracteres hexadecimais minúsculos do arquivo efetivamente revisado.

```json
{"imagem":"I0001","sha256":"SUBSTITUIR_PELO_HASH_DO_ARQUIVO","paciente":"P0001","lesao":"L0001","visita":"V0001","data":"2026-01-20","conjunto":"treino","largura":640,"altura":480,"contorno":[{"x":231,"y":154},{"x":396,"y":190},{"x":366,"y":300},{"x":245,"y":310}],"aprovacoes":[{"revisor":"R01","aprovado":true,"independente":true},{"revisor":"R02","aprovado":true,"independente":true}]}
```

Use os prefixos I, P, L e V com 4 a 8 dígitos e R com 2 a 5 dígitos. Zeros à esquerda não distinguem pessoas nem revisores. Calcule o hash localmente, por exemplo com `(Get-FileHash -Algorithm SHA256 -LiteralPath 'D:\estudo\I0001.jpg').Hash.ToLowerInvariant()` no PowerShell.

## Rodar o ensaio

Escolha uma saída nova e protegida fora do Git. A primeira execução verifica a integridade das três partições, treina só no grupo de treino e escolhe o limiar no grupo de validação. O relatório deixa o campo `teste` nulo.

```sh
python -B train.py D:/estudo/manifesto.jsonl D:/estudo/experimento01
```

Depois de congelar dados, código e protocolo, faça uma única avaliação final. Com o mesmo manifesto e ambiente, o script refaz o ajuste determinístico antes de avaliar os pacientes reservados. Registre externamente a versão do protocolo e as execuções. Se usar o resultado do teste para orientar mudanças, reserve outro grupo independente para o novo teste final.

```sh
python -B train.py D:/estudo/manifesto.jsonl D:/estudo/teste-final --avaliar-teste
```

O relatório agregado `relatorio.json` apresenta contagens, média de Dice e IoU por fotografia e média por paciente. Nesta última, primeiro calcula a média das fotos de cada pessoa e depois dá o mesmo peso às pessoas. Uma máscara predita vazia conta como zero em ambas as métricas e também entra em `sem_mascara`. O relatório omite identificadores, contornos e resultados individuais. Proteja também os agregados, principalmente em amostras pequenas.

## Implementação e interpretação

- O treinamento restringe a dimensão máxima a 800 pixels, sem ampliar. O Pillow usa interpolação bilinear. O navegador pode gerar pixels diferentes ao reamostrar ou recomprimir o JPEG. Para comparar versões, mantenha a preparação das imagens constante e faça um teste adicional do fluxo completo no navegador.
- O polígono define a classe de cada centro de pixel por paridade. A regressão logística usa penalidade L2 de 0,001, exceto no intercepto. Amostra até 192 pixels por classe por foto, sem reposição, com semente derivada do código da foto. Dá peso igual a cada paciente, a cada foto dentro do paciente e às duas classes em cada imagem.
- O ajuste escolhe entre limiares de 0,30 a 0,70 em passos de 0,05 pela média de Dice por paciente na validação. Em empate prevalece o mais próximo de 0,50 e depois o maior. As métricas usam todos os pixels da resolução de avaliação, sem selecionar só as previsões favoráveis.
- O arquivo `modelo.json` contém `version` igual a 1, `features` na ordem `r, g, b, rn, gn, red, radius, bias` e `weights` com oito coeficientes. Use R, G, B entre 0 e 255. Os três primeiros valores são R/255, G/255 e B/255. Depois vêm R e G divididos por max(1, R+G+B), a diferença r-g, a distância ao centro `Math.hypot(x+0.5-width/2, y+0.5-height/2) / Math.min(width,height)` e a constante 1. Os índices x e y começam em zero.
- A classe positiva corresponde à soma ponderada maior ou igual a zero. O intercepto já incorpora o limiar escolhido. Não aplique o limiar de validação uma segunda vez. Esse escore não é uma probabilidade clínica.
- A avaliação cobre a máscara binária de pixels. Se uma integração futura escolher um componente, converter a máscara em polígono, exigir um marcador ou recusar imagens, avalie também a cobertura, os erros e as recusas do fluxo final. Fotos sem contorno revisado permanecem fora do ensaio supervisionado e devem entrar separadamente na avaliação de cobertura.

Não inclua imagens, manifestos, relatórios, pesos ou dados de revisão no Git. A regra local de exclusão é uma proteção adicional. Guarde os arquivos de pesquisa no ambiente autorizado.
