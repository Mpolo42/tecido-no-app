# Acompanhamento do pé diabético

## Primeiro acesso

1. Cada cadastro corresponde a uma lesão. O formulário público continua aceitando uma foto inicial opcional. Para acompanhar outra lesão, use outro cadastro e outro vínculo. Não misture pés ou lesões na mesma série.
2. No painel da equipe, abra **Fotos e acesso** junto ao nome. Confira a identidade pelo canal já estabelecido no atendimento. Clique em **Gerar convite de 24 horas** e entregue o convite em privado. Ele é exibido uma vez. Se for perdido, revogue o convite antes de emitir outro.
3. O paciente abre **Entrar** e **Criar conta de paciente**, cola o convite e define sua senha. Deve guardar o identificador exibido e confirmá-lo com a equipe em até sete dias. Não peça a senha nem o código do autenticador.
4. A equipe abre **Fotos e acesso** novamente ou usa **Atualizar situação**. Confira a identidade e o identificador com o paciente, marque a confirmação e clique em **Aprovar vínculo**. Recuse solicitações incorretas.
5. O paciente entra com o identificador e a senha, configura um aplicativo autenticador e confirma o segundo fator. **Meu acompanhamento** permite adicionar fotos e abrir o **Chat educativo**.

O cadastro direto no Auth permanece desativado. A função cria uma conta de paciente somente após consumir um convite aleatório de uso único. Internamente, o Auth usa um identificador aleatório com domínio reservado `.invalid`, sem entrega de e-mail. Em caso de perda da senha, do identificador ou do autenticador, confirme a identidade pelo canal habitual, revogue o vínculo e gere novo convite. A recuperação por e-mail continua disponível para a equipe. Revogar impede novas consultas e envios. A conta anterior continua no Auth sem acesso clínico. A remoção definitiva de contas segue a política de retenção.

## Fotos e medidas

- O botão **Adicionar foto** aceita um arquivo por envio. O limite por cadastro é de dez fotos de acompanhamento por período móvel de 24 horas. A data de captura é obrigatória. A foto inicial fica sem data confirmada até a medição pela equipe.
- Use iluminação e distância consistentes, uma referência visível de 1 cm ao lado da lesão no mesmo plano e câmera perpendicular. A equipe deve definir a técnica de captura. Não remova curativos nem toque na ferida para obter a imagem. Sem escala confiável, mantenha apenas o registro visual.
- A equipe abre **Ver foto** e **Medir área**, confirma a data e marca a escala e o contorno. O ajuste opcional aprende as cores a partir da marcação local. O modelo pode recusar contrastes insuficientes. Revise a sugestão e corrija ou restaure a marcação manual. A área e a data ficam registradas. Os pontos não são armazenados. Refazer uma medida substitui a anterior.
- A partir de três datas medidas, uma regressão de Theil–Sen analisa até as 30 datas mais recentes, usando a mediana por dia. O resultado pode ser aumento, redução, pequena variação ou inconclusivo. O cálculo verifica o efeito de retirar uma data de cada vez. A faixa de 10% e as verificações de dispersão de 25% são parâmetros experimentais sem validação clínica. Imagens sem medida ficam de fora. Ângulo, escala, luz e curvatura alteram a estimativa.
- A comparação descreve a área aparente. Não determina cicatrização, infecção, gravidade, profundidade nem grau de Wagner. A decisão sobre melhora ou piora cabe à equipe clínica. O chat usa respostas educativas selecionadas por tema no próprio navegador. Não há monitoramento ou encaminhamento automático de mensagens à equipe.

## Operação

Aplique a migração `patient_photo_history` antes de publicar a função `patient-portal` com JWT obrigatório. Preserve o segundo fator e o bucket privado. A equipe pode revogar o vínculo sem apagar as fotos. A exclusão do cadastro remove o vínculo e o histórico e coloca os arquivos na fila protegida. A limpeza processa até 20 objetos por chamada. Confira a fila e repita a limpeza até não haver pendências. Envios interrompidos ficam sujeitos a uma janela de segurança de uma hora.

As migrações e os testes de banco usam privilégios explícitos. Execute os testes pgTAP apenas em banco local descartável. Em homologação, use dados fictícios para validar convite, recusa, aprovação, MFA, vínculo incorreto, revogação durante envio, visualização, exclusão, limpeza e separação entre pacientes. Não registre convites, fotos, senhas ou tokens em logs.

## Referências

- [Ministério da Saúde, cuidados com o pé diabético](https://bvsms.saude.gov.br/pe-diabetico-3/)
- [NICE NG19, avaliação e tratamento](https://www.nice.org.uk/guidance/ng19/chapter/Recommendations)
- [Limitações da avaliação por fotografia de celular](https://pubmed.ncbi.nlm.nih.gov/28842686/)
- [Calibração e curvatura em planimetria digital](https://pmc.ncbi.nlm.nih.gov/articles/PMC8875057/)
- [Supabase, limitações de entrega de e-mail](https://supabase.com/docs/guides/auth/auth-smtp)
