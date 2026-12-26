# Acompanhamento do pé diabético

## Primeiro acesso

1. Cada cadastro corresponde a uma lesão. O formulário público continua aceitando uma foto inicial opcional. Para acompanhar outra lesão, use outro cadastro e outro vínculo. Não misture pés ou lesões na mesma série.
2. No painel da equipe, abra **Fotos e acesso** junto ao nome. Confira a identidade pelo canal já estabelecido no atendimento. Clique em **Gerar convite de 24 horas** e entregue o convite em privado. Ele é exibido uma vez. Se for perdido, revogue o convite antes de emitir outro.
3. O paciente abre **Entrar** e **Criar conta de paciente**, cola o convite e define sua senha. Deve guardar o identificador exibido e confirmá-lo com a equipe em até sete dias. Não peça a senha nem o código do autenticador.
4. A equipe abre **Fotos e acesso** novamente ou usa **Atualizar situação**. Confira a identidade e o identificador com o paciente, marque a confirmação e clique em **Aprovar vínculo**. Recuse solicitações incorretas.
5. O paciente entra com o identificador e a senha, configura um aplicativo autenticador e confirma o segundo fator. **Meu acompanhamento** permite adicionar fotos e abrir o **Chat educativo**.

O cadastro direto no Auth permanece desativado. A função cria uma conta de paciente somente após consumir um convite aleatório de uso único. Internamente, o Auth usa um identificador aleatório com domínio reservado `.invalid`, sem entrega de e-mail. Em caso de perda da senha, do identificador ou do autenticador, confirme a identidade pelo canal habitual, revogue o vínculo e gere novo convite. A recuperação por e-mail continua disponível para a equipe. Revogar impede novas consultas e envios. A conta anterior continua no Auth sem acesso clínico. A remoção definitiva de contas segue a política de retenção.

## Fotos e medidas

### Comparação automática

- O botão **Adicionar foto** aceita um arquivo por envio. O limite por cadastro é de dez fotos de acompanhamento por período móvel de 24 horas. A data de captura é obrigatória. Se a foto inicial estiver sem data, o paciente com vínculo ativo ou a equipe pode abrir **Ver foto** e confirmar a data de captura uma vez. Se não souber a data, deixe-a em branco.
- Imprima a [folha de marcadores](../public/marcador-tecido-no.pdf) em A4 a 100%. Verifique com uma régua se a barra mede 5 cm e o quadrado preto externo mede 2 cm. Preserve a margem branca e use uma única referência ao lado da ferida, no mesmo plano e sem contato com a lesão. Não remova curativos para fotografar. Use iluminação uniforme, câmera de frente e apenas uma ferida centralizada. Se não for seguro usar o marcador, guarde a foto sem ele.
- Ao abrir ou atualizar o histórico, inclusive após enviar uma foto, o navegador usa o último registro de cada uma das três datas de captura mais recentes. Antes disso, o cálculo não baixa imagens. Se as três já têm medidas profissionais, o gráfico manual tem prioridade. Nos demais casos, a função autenticada confere a permissão para cada foto. O navegador reconhece a escala pelos três quadrados concêntricos e usa agrupamento de cores em duas classes para estimar o contorno central. O modelo é ajustado de novo a cada foto. A análise automática não usa dados de treinamento de pacientes e não grava a estimativa no banco.
- **Ver contornos** exibe as imagens com o traçado proposto. As barras indicam as três áreas estimadas e o percentual expressa a diferença entre a primeira e a última estimativa. Uma regressão de Theil–Sen com teste de sensibilidade classifica a tendência. Não há cálculo numérico com marcador ausente, imagem ambígua ou repetida ou divergência acima de 25% em relação à medida profissional da mesma foto. Uma série inconsistente também é inconclusiva. Não use uma estimativa cujo contorno inclua outro objeto ou não siga a ferida.
- O sistema não verifica se a impressão tem o tamanho físico correto, se o marcador e a ferida estão no mesmo plano ou se as fotos são da mesma lesão. Sombra, cor da pele, tecido, fundo, luz, inclinação e curvatura podem alterar o resultado. Os testes usaram exemplos sintéticos. Não há validação clínica para inferir melhora ou piora.
- A indicação **Revisar fotos** no painel da equipe identifica cadastros com três ou mais datas e último envio sem medição profissional. O aumento estimado também gera um aviso no histórico. Não há alerta externo, monitoramento contínuo ou atendimento de emergência pelo site.

### Revisão pela equipe

- A equipe abre **Ver foto** e **Medir área**, confirma a data e escolhe o lado externo preto do marcador de 2 cm ou um intervalo de régua de 1 cm. Marque os extremos do trecho correspondente e o contorno da lesão. O ajuste opcional aprende as cores a partir da marcação local. O modelo pode recusar contrastes insuficientes. Revise a sugestão e corrija ou restaure a marcação manual. A área e a data ficam registradas. Os pontos não são armazenados. Refazer uma medida substitui a anterior.
- A partir de três datas medidas, uma regressão de Theil–Sen analisa até as 30 datas mais recentes, usando a mediana por dia. O resultado pode ser aumento, redução, pequena variação ou inconclusivo. O cálculo verifica o efeito de retirar uma data de cada vez. A faixa de 10% e as verificações de dispersão de 25% são parâmetros experimentais sem validação clínica. Imagens sem medida ficam de fora. Ângulo, escala, luz e curvatura alteram a estimativa.
- A comparação descreve a área aparente. Não determina cicatrização, infecção, gravidade, profundidade nem grau de Wagner. A decisão sobre melhora ou piora cabe à equipe clínica. O chat usa respostas educativas selecionadas por tema no próprio navegador. Não há monitoramento ou encaminhamento automático de mensagens à equipe.

## Operação

Aplique as migrações `patient_photo_history` e `confirm_initial_photo_date` antes de publicar a função `patient-portal` com JWT obrigatório. Preserve o segundo fator e o bucket privado. A equipe pode revogar o vínculo sem apagar as fotos. A exclusão do cadastro remove o vínculo e o histórico e coloca os arquivos na fila protegida. A limpeza processa até 20 objetos por chamada. Confira a fila e repita a limpeza até não haver pendências. Envios interrompidos ficam sujeitos a uma janela de segurança de uma hora.

As migrações e os testes de banco usam privilégios explícitos. Execute os testes pgTAP apenas em banco local descartável. Em homologação, use dados fictícios para validar convite, recusa, aprovação, MFA, vínculo incorreto, revogação durante envio, visualização, exclusão, limpeza e separação entre pacientes. Não registre convites, fotos, senhas ou tokens em logs.

## Referências

- [Ministério da Saúde, cuidados com o pé diabético](https://bvsms.saude.gov.br/pe-diabetico-3/)
- [NICE NG19, avaliação e tratamento](https://www.nice.org.uk/guidance/ng19/chapter/Recommendations)
- [Limitações da avaliação por fotografia de celular](https://pubmed.ncbi.nlm.nih.gov/28842686/)
- [Calibração e curvatura em planimetria digital](https://pmc.ncbi.nlm.nih.gov/articles/PMC8875057/)
- [Supabase, limitações de entrega de e-mail](https://supabase.com/docs/guides/auth/auth-smtp)
