# Acompanhamento do pé diabético

## Primeiro acesso

1. Cada cadastro corresponde a uma lesão. O formulário público continua aceitando uma foto inicial opcional. Para acompanhar outra lesão, use outro cadastro e outro vínculo. Não misture pés ou lesões na mesma série.
2. No painel da equipe, abra **Fotos e acesso** junto ao nome. Confira a identidade pelo canal já estabelecido no atendimento. Clique em **Gerar convite de 24 horas** e entregue o convite em privado. Ele é exibido uma vez. Se for perdido, revogue o convite antes de emitir outro.
3. O paciente abre **Entrar** e **Criar conta de paciente**, cola o convite e define sua senha. Deve guardar o identificador exibido e confirmá-lo com a equipe em até sete dias. Não peça a senha nem o código do autenticador.
4. A equipe abre **Fotos e acesso** novamente ou usa **Atualizar situação**. Confira a identidade e o identificador com o paciente, marque a confirmação e clique em **Aprovar vínculo**. Recuse solicitações incorretas.
5. O paciente entra com o identificador e a senha, configura um aplicativo autenticador e confirma o segundo fator. **Meu acompanhamento** permite adicionar fotos e abrir o **Chat educativo**.

O cadastro direto no Auth permanece desativado. A função cria uma conta de paciente somente após consumir um convite aleatório de uso único. Internamente, o Auth usa um identificador aleatório com domínio reservado `.invalid`, sem entrega de e-mail. Em caso de perda da senha, do identificador ou do autenticador, confirme a identidade pelo canal habitual, revogue o vínculo e gere novo convite. A recuperação por e-mail continua disponível para a equipe. Revogar impede novas consultas e envios. A conta anterior continua no Auth sem acesso clínico. A remoção definitiva de contas segue a política de retenção.

## Fotos e medidas

### Como fotografar

- O botão **Adicionar foto** aceita um arquivo por envio. O limite por cadastro é de dez fotos de acompanhamento por período móvel de 24 horas. A data de captura é obrigatória. Se a foto inicial estiver sem data, o paciente com vínculo ativo ou a equipe pode abrir **Ver foto** e confirmar a data de captura uma vez. Se não souber a data, deixe-a em branco.
- O cadastro inicial e o histórico permitem selecionar uma imagem ou abrir a **Câmera guiada**. Para fotografar, autorize a câmera pelo navegador. O site pede apenas vídeo, sem áudio. Se a câmera não estiver disponível, volte e escolha um arquivo. A câmera é desligada ao cancelar, capturar ou sair da tela.
- Centralize uma única ferida no círculo e deixe a pele ao redor visível. Fotografe de frente, na mesma posição e distância, com luz uniforme e sem zoom. Confira os avisos de iluminação e nitidez. Evite rostos, documentos e nomes. Não remova curativos para fotografar.
- No histórico com acesso autorizado, **Sobrepor foto anterior** ajuda a repetir o enquadramento. Ajuste a transparência e alinhe os detalhes da pele ao redor da ferida. A imagem anterior e as guias ficam fora do arquivo capturado. Confira a prévia e a data. Para refazer a foto, abra a câmera de novo. Só há envio quando você confirma e salva.
- O marcador é opcional. Para usá-lo, imprima a [folha de marcadores](../public/marcador-tecido-no.pdf) em A4 a 100%. Verifique com uma régua se a barra mede 5 cm e o quadrado preto externo mede 2 cm. Preserve a margem branca e use uma única referência ao lado da ferida, no mesmo plano e sem contato com a lesão. Se não for seguro usar o marcador, guarde a foto sem ele.

Na prévia, o navegador reprocessa a imagem como no envio, verifica luz, marcador e possibilidade de obter um contorno. Esses avisos não impedem o envio de uma foto em formato e tamanho válidos. Se você substituir uma foto sem contorno automático, a prévia conta as novas tentativas e quantas obtiveram contorno. A contagem é local e se encerra ao fechar a prévia. Uma foto aceitável isoladamente ainda pode falhar no alinhamento com as demais.

### Comparação automática
- Ao abrir ou atualizar o histórico, inclusive após enviar uma foto, o navegador usa o último registro de cada uma das três datas de captura mais recentes. Antes disso, o cálculo não baixa imagens. Se as três já têm medidas profissionais, o gráfico manual tem prioridade. Se uma das fotos tiver revisão sem escala, aplicam-se as regras da seção seguinte. Nos demais casos, a função autenticada confere a permissão para cada foto. O navegador usa agrupamento de cores para estimar o contorno central em cada foto e seleciona o modo automaticamente. Nenhuma foto é enviada a serviços externos de IA. As estimativas automáticas sem revisão são temporárias.
- **Com marcador de 2 cm** nas três fotos, o modelo reconhece a escala pelos quadrados concêntricos. As barras indicam as áreas aparentes em cm². Quando há tendência consistente, o percentual informa a variação entre a primeira e a última estimativa.
- **Modo visual** quando faltar uma ou mais escalas. O navegador tenta alinhar os três pares de fotos por detalhes ao redor do contorno, compensando pequenas mudanças de distância, posição e rotação. As barras comparam o tamanho aparente com a primeira foto, sem apresentar cm² ou percentuais. Se as escalas existentes contradisserem o alinhamento, a iluminação mudar demais ou faltarem detalhes em comum, a comparação fica inconclusiva.
- **Ver contornos** exibe as imagens com o traçado proposto. Se ele incluir outro objeto ou não acompanhar a borda da ferida, desconsidere o resultado e peça uma revisão. Diferenças de formato e de cor podem decorrer da iluminação ou da posição do pé.
- Uma regressão de Theil–Sen com teste de sensibilidade classifica a tendência. Imagens repetidas, contornos ambíguos e divergências relevantes das medidas profissionais podem impedir a comparação. No modo visual, o modelo só aponta uma direção se a variação relativa for de pelo menos 20% entre os extremos e a tendência for consistente. O limite é experimental e não tem significado clínico.
- O sistema não verifica se a impressão tem o tamanho físico correto, se o marcador e a ferida estão no mesmo plano ou se as fotos são da mesma lesão. Sombra, cor da pele, tecido, fundo, luz, inclinação e curvatura podem alterar o resultado. As sequências sintéticas verificam o cálculo. Os ensaios com imagens reais isoladas medem somente o desempenho técnico do contorno. Não há validação clínica para inferir melhora ou piora.
- A indicação **Revisar fotos** no painel da equipe identifica cadastros com três ou mais datas e último envio sem medição profissional. O aumento estimado também gera um aviso no histórico. Não há alerta externo, monitoramento contínuo ou atendimento de emergência pelo site.

### Revisão pela equipe

- Em **Ver foto**, o paciente com vínculo ativo pode **Solicitar revisão**. O pedido aparece no painel da equipe, inclusive quando uma foto já revisada precisa de nova conferência. O paciente vê a situação do pedido, sem acesso ao desenho salvo.
- A equipe abre **Revisar contorno ou medir**, confere a lesão, a data e pode registrar uma visita com V e quatro a oito algarismos. Use o mesmo código para ângulos da mesma visita, sem incluir dados pessoais. Uma visita pertence a um cadastro e a uma data. A equipe vê as fotos agrupadas por dia e visita.
- Selecione **Sem escala** ou marque dois extremos do lado externo preto do marcador de 2 cm ou de um intervalo de régua de 1 cm. Uma revisão sem escala não produz cm². Ao substituir uma medida, confirme a retirada do valor anterior.
- Desenhe a borda ou use **Sugerir contorno**. Se houver regiões concorrentes, tente **Indicar centro da ferida**. Verifique todos os limites, mova pontos por arrasto ou teclado, desfaça a sugestão ou marque manualmente. O ajuste opcional por cores continua disponível. Confirme as verificações antes de salvar. Uma nova revisão substitui a anterior e conclui o pedido em aberto.
- O banco confere as permissões, a geometria e a escala e recalcula a área. A equipe autorizada pode reabrir os pontos salvos. Se o serviço de revisões não responder, o histórico permite ver e adicionar fotos, mas suspende a comparação e a edição das medições. Atualize o histórico para tentar de novo.
- Uma revisão sem escala nas três datas mais recentes impede que um contorno automático substitua a correção. Quando todos os três contornos foram conferidos, a equipe pode comparar visualmente as três datas. O alinhamento exige referências externas ao desenho, iluminação compatível e escalas coerentes. Se essas verificações falharem, o resultado é inconclusivo. Nenhum contorno sugerido sem confirmação entra nesse cálculo.
- A partir de três datas medidas, uma regressão de Theil–Sen analisa até as 30 datas mais recentes, usando a mediana por dia. O resultado pode ser aumento, redução, pequena variação ou inconclusivo. O cálculo verifica o efeito de retirar uma data de cada vez. A faixa de 10% e as verificações de dispersão de 25% são parâmetros experimentais sem validação clínica. Imagens sem medida ficam de fora. Ângulo, escala, luz e curvatura alteram a estimativa.
- A comparação descreve a área aparente. Não determina cicatrização, infecção, gravidade, profundidade nem grau de Wagner. A decisão sobre melhora ou piora cabe à equipe clínica. O chat usa respostas educativas selecionadas por tema no próprio navegador. Não há monitoramento ou encaminhamento automático de mensagens à equipe.

### Pesquisa e validação

O [modelo treinado com FUSeg](../research/fuseg/README.md) sugere contornos para conferência. Ele pode marcar tecido saudável, omitir partes da região ou recusar uma imagem. O [protocolo de treino local](../research/segmentation/README.md) permite comparar o método com uma segunda abordagem usando dupla revisão, separação por pessoa e dados autorizados. Nenhuma foto ou revisão do site é transferida automaticamente para pesquisa. Antes de uso clínico, a equipe precisa avaliar o desempenho em pessoas independentes, inclusive em imagens recusadas.

## Operação

Em homologação, aplique na ordem as migrações até `20261228004159_assisted_photo_reviews.sql`, incluindo `patient_photo_history` e `confirm_initial_photo_date`, antes de publicar a função `patient-portal` com JWT obrigatório. Preserve o segundo fator e o bucket privado. A equipe pode revogar o vínculo sem apagar as fotos. A exclusão do cadastro remove o vínculo e o histórico e coloca os arquivos na fila protegida. A limpeza processa até 20 objetos por chamada. Confira a fila e repita a limpeza até não haver pendências. Envios interrompidos ficam sujeitos a uma janela de segurança de uma hora.

As migrações e os testes de banco usam privilégios explícitos. Execute os testes pgTAP apenas em banco local descartável. Em homologação, use dados fictícios para validar convite, recusa, aprovação, MFA, vínculo incorreto, revogação durante envio, visualização, exclusão, limpeza e separação entre pacientes. Não registre convites, fotos, senhas ou tokens em logs.

## Referências

- [Ministério da Saúde, cuidados com o pé diabético](https://bvsms.saude.gov.br/pe-diabetico-3/)
- [NICE NG19, avaliação e tratamento](https://www.nice.org.uk/guidance/ng19/chapter/Recommendations)
- [Limitações da avaliação por fotografia de celular](https://pubmed.ncbi.nlm.nih.gov/28842686/)
- [Calibração e curvatura em planimetria digital](https://pmc.ncbi.nlm.nih.gov/articles/PMC8875057/)
- [Supabase, limitações de entrega de e-mail](https://supabase.com/docs/guides/auth/auth-smtp)
