# Central de Treinamento da IA

A Central usa um acervo de pesquisa próprio. Fotos, anotações, versões e permissões ficam separados dos cadastros de acompanhamento. Nenhuma foto clínica é importada automaticamente. A Central aprende a delimitar uma região da imagem. O grau de Wagner é opcional, exige avaliação clínica documentada e fica fora do ajuste do modelo.

## Primeira leitura

1. Entre pela conta administrativa, confirme o segundo fator e escolha **Central de Treinamento da IA** no painel. Filtre pelo código ou pela presença de sugestão. A lista só carrega os códigos e o andamento. O navegador pede a imagem privada quando a equipe abre a ficha.
2. Examine a imagem original. Se aparecer um identificador ou a imagem não permitir a delimitação, use **Retirar do lote** e escolha o motivo. A retirada preserva o histórico. A correção de uma identificação visível precisa ser feita em ambiente restrito antes de nova inclusão.
3. Use a sugestão, desenhe à mão ou ajuste os vértices. Confira o resultado com e sem sobreposição. Brilho, contraste e zoom modificam apenas a visualização. O marcador físico é dispensável para treinar o contorno.
4. Use códigos de pesquisa de quatro a oito algarismos com prefixos P, L e V para pessoa, lesão e visita. Não use nomes, telefones ou prontuários. Confirme a data a partir dos registros autorizados. Uma data extraída da câmera é apenas uma pista. Não confunda data de envio com captura. Deixe informações desconhecidas em branco até o consenso.
5. Confira a borda antes de salvar. **Salvar e avançar** abre a próxima foto que exige sua atuação na seleção atual. As gravações conferem a revisão no banco para evitar sobreposição de edições simultâneas. Uma alteração feita em outra sessão requer nova conferência.

## Segunda leitura e consenso

A conta de revisão entra pelo mesmo login e segundo fator. Ela vê a fila de pesquisa habilitada para sua função. A primeira leitura e a sugestão ficam ocultas até a segunda marcação. A partir daí os dois revisores podem comparar os traçados e propor um consenso. A outra pessoa precisa confirmar a mesma versão. Qualquer ajuste no consenso exige nova confirmação. Só entram no lote fotos com duas leituras, consenso aprovado, identificação codificada, data e conjunto completos. A equipe pode reabrir casos e consultar os registros por código de revisor e horário.

O operador do projeto cadastra o segundo profissional em **Auth**, verifica a identidade e habilita apenas o papel de pesquisa pelo UUID confirmado. Um revisor de pesquisa não precisa de permissão administrativa. Nunca compartilhe a conta administrativa. Não atribua esse papel a contas de pacientes. O procedimento abaixo usa um parâmetro para uma conta da equipe já verificada.

```sql
insert into private.training_reviewers(user_id)
select id from auth.users
where id = $1::uuid and email_confirmed_at is not null
  and not exists (select from private.admin_users a where a.user_id = $1::uuid)
  and not exists (select from private.portal_links l where l.user_id = $1::uuid)
on conflict do nothing;
```

Para revogar, retire apenas o vínculo correspondente em `private.training_reviewers` e encerre as sessões dessa conta. Preserve o histórico. A primeira leitura cabe à administração e a segunda a um revisor autorizado distinto. Nenhum usuário é inscrito automaticamente pela migração.

## Treino e comparação

Reserve pessoas distintas para treino, validação e teste. Todas as visitas da mesma pessoa pertencem ao mesmo grupo. Registre o código de forma consistente, inclusive para fotos de outras lesões. O sistema verifica códigos, conteúdo repetido, integridade dos arquivos por SHA-256, dimensões e revisões. A identificação de fotos quase idênticas ou de uma mesma pessoa com códigos diferentes requer conferência da equipe.

Em **Treinar e comparar versões**, o navegador treina com todos os casos aprovados do grupo de treino, usando uma tarefa em segundo plano. Ele calcula características de cor, posição e vizinhança em uma grade de 128 por 128, ajusta uma regressão logística regularizada e escolhe o limiar pelo Dice na validação. Os resultados são calculados por pessoa. O Dice compara duas áreas delimitadas e vale um quando coincidem. Uma recusa recebe zero. A cobertura mede a proporção com sugestão. A concordância compara as duas leituras originais.

O banco mantém versões registradas com os dados de entrada e o usuário responsável. As métricas são calculadas no navegador da equipe. O banco confere formato, intervalo, partições e revisões, mas não reproduz os cálculos. Os registros servem à pesquisa interna. Selecionar uma versão permite consultá-la na primeira leitura. É possível restaurar a referência original. Reabrir uma aprovação invalida o uso de versões dependentes. Uma avaliação final requer o mesmo lote e modelo congelados e só pode ser registrada uma vez para as pessoas reservadas. Uma nova etapa de pesquisa precisa de um conjunto independente.

A escolha de uma versão aqui não altera o atendimento. O desempenho clínico, a concordância entre serviços e eventuais erros por tipo de imagem exigem avaliação independente antes de qualquer nova aplicação. O [modelo original](../research/fuseg/README.md) usa FUSeg. O [ensaio Python](../research/segmentation/README.md) é uma comparação independente, com características e método de exportação próprios.

## Integridade e operação

As migrações da Central criam o bucket privado `research-training`, as tabelas com acesso direto bloqueado e as funções de revisão. As cópias de trabalho são JPEG com orientação aplicada, sem metadados originais e com caminhos codificados. A importação deste acervo foi pontual. Incluir ou retirar arquivos no Drive não sincroniza a Central. Não inclua metadados individuais, exportações de pacientes ou fotos no repositório. Rode os testes SQL somente num banco descartável.

A versão em produção usa a mesma política de autenticação em dois fatores dos demais painéis. Para conferir o fluxo, use dois profissionais de teste, três pessoas fictícias distintas, uma por grupo, e uma conta sem permissão. Verifique a recusa de uma segunda aprovação do mesmo autor e a retirada de uma revisão do lote antes de testar a restauração.
