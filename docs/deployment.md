# Implantação e administração

## Alvos e separação de ambientes

O alvo de produção indicado é o projeto Vercel `mpolo-42s-projects/tecido-no-app`, domínio `https://tecido-no-app-inky.vercel.app`, com Supabase `rmgjmyxazwzgfztastqx`. Uma preview que aponta para esse Supabase também acessa produção: use projeto Supabase separado e dados sintéticos para homologação. Revise o `connect-src` em `vercel.json` ao trocar de projeto.

Antes de executar desenvolvimento conectado, migrações ou releases, confira repositório, commit, equipe, projeto e ambiente. A CLI Vercel 64.7.0 foi consultada em 20/10/2026 e retornou `Logged out`. Não foi realizado login, vínculo nem deploy por essa CLI. A publicação do frontend pode usar a integração Git existente, após revisão e confirmação desses alvos no painel.

Não registre arquivos `.env`, `.vercel`, credenciais ou exports de pacientes no Git nem como artefatos da CI. Não imprima valores secretos para verificar configuração: confira os nomes das variáveis e o ambiente ao qual pertencem.

## Variáveis

| Nome | Local | Finalidade |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Vercel / `.env.local` de teste | URL pública do Supabase do ambiente |
| `VITE_SUPABASE_ANON_KEY` | Vercel / `.env.local` de teste | Chave pública `anon` legada compatível com o gateway das funções |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Runtime padrão das Edge Functions | Acesso ao projeto e validação do usuário |
| `SUPABASE_SERVICE_ROLE_KEY` | Somente runtime padrão das Edge Functions | Operações internas privilegiadas após validação no servidor |
| `ALLOWED_ORIGINS` | Runtime das Edge Functions, opcional | Origens adicionais explícitas, separadas por vírgula |

Todo nome iniciado por `VITE_` entra no JavaScript público. Não crie `VITE_SUPABASE_SERVICE_ROLE_KEY`. As funções mantêm `verify_jwt=true`; uma migração para chaves publishable novas exige revisar essa compatibilidade antes da troca. Não desative a verificação como correção de um erro de chave.

As origens padrão incluem o domínio oficial e loopback de desenvolvimento. CORS limita o navegador, mas não autentica clientes nem substitui as cotas e a autorização. Nunca use `*` para liberar previews; inclua somente a origem exata aprovada e remova-a ao encerrar o teste.

## Acesso de pacientes

Consulte [acompanhamento](acompanhamento.md) para emissão de convites, aprovação, segundo fator e recuperação de contas com identificador.

## Redefinição de senha

Configure o provedor de e-mail do Supabase Auth com mínimo de 6 caracteres, letras maiúsculas e minúsculas, dígitos e símbolos, mantendo a troca segura habilitada. O formulário do site aceita de 6 a 12 caracteres e rejeita valores maiores sem cortar o texto. O teto de 12 é do formulário. A configuração do provedor define o mínimo para o projeto inteiro. O login aceita credenciais anteriores de outros comprimentos. Recomende o uso dos 12 caracteres e mantenha o segundo fator administrativo obrigatório.

## E-mails de autenticação na Brevo

Os quatro modelos ficam em [supabase/templates](../supabase/templates). O arquivo [config.toml](../supabase/config.toml) define os assuntos e usa uma caixa local de teste. Publicar o código do site não altera o SMTP de produção. Mantenha o cadastro aberto no Auth desabilitado e preserve os convites de pacientes por identificador.

| Tela em Authentication → Emails → Templates | Arquivo | Assunto |
| --- | --- | --- |
| Invite user | [invite.html](../supabase/templates/invite.html) | Você foi convidado para a equipe Tecido-NO |
| Reset password | [recovery.html](../supabase/templates/recovery.html) | Redefina sua senha do Tecido-NO |
| Confirm sign up | [confirmation.html](../supabase/templates/confirmation.html) | Confirme seu cadastro no Tecido-NO |
| Password changed | [password_changed.html](../supabase/templates/password_changed.html) | Sua senha foi alterada com sucesso |

1. Use o plano gratuito da Brevo. Cadastre **Tecido-NO** como remetente e confirme o endereço na própria caixa de entrada. Sem domínio autenticado, [a Brevo pode substituir o endereço exibido](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders). Se o provedor bloquear o envio, mantenha o SMTP atual até resolver a validação.
2. Confira a ativação dos envios transacionais e gere uma chave dedicada ao projeto em [Brevo → SMTP & API](https://app.brevo.com/settings/keys/smtp). Configure o [SMTP no Supabase](https://developers.brevo.com/docs/supabase-smtp-integration) com o endereço verificado, nome **Tecido-NO**, servidor `smtp-relay.brevo.com`, porta `587`, login SMTP e chave SMTP como senha. Não use a senha da caixa de entrada. Mantenha as credenciais fora do Git, do frontend e dos logs.
3. Em **Authentication → Emails → Templates**, salve os assuntos e o código HTML correspondente. Ative o aviso **Password changed**. Mantenha `{{ .ConfirmationURL }}` nos três botões de ação e evite o rastreamento de links. Verifique se o redirecionamento de convite e recuperação permite exatamente `https://tecido-no-app-inky.vercel.app/redefinir-senha`. Não envie links de acesso ou capturas de mensagens reais a terceiros.
4. Teste em caixa autorizada. Confira remetente, entrega, pasta de spam, corpo em português e o destino dos botões. A pessoa convidada ainda precisa da concessão explícita de acesso. Se houver falha, restaure a configuração anterior no painel, confira os registros do Auth e o estado da entrega na Brevo.

O teste `node tests/authEmails.local.mjs` roda após `supabase start` no ambiente descartável da CI. Ele cria uma conta sintética, lê o Mailpit local, verifica os links de convite e recuperação e confere o aviso de alteração. O teste estático de confirmação de cadastro preserva a restrição de novas inscrições. A entrega externa precisa ser verificada separadamente.

## Validação antes da publicação

```sh
npm ci
npm run lint
npm test
npm run build
npm audit --omit=dev --audit-level=high
```

Use a CLI Supabase 2.121.0 e Docker para a matriz de autorização no banco local descartável. Não acrescente `--linked`, URL remota ou senha a estes comandos:

```sh
npx --yes supabase@2.121.0 db start
npx --yes supabase@2.121.0 db reset --local --no-seed
npx --yes supabase@2.121.0 test db --local
```

O reset apaga somente a base local indicada por `--local`. A CI executa esses comandos em runner descartável; não utiliza segredos de Supabase ou Vercel. Ela não publica código nem aplica migrações remotas. Os checks são `quality` e `database-security`.

## Ordem da publicação

1. Registre o commit revisado e um ponto de recuperação com backup verificado de banco e arquivos. Confirme o histórico remoto de migrações; em projeto existente, reconcilie a baseline antes de aplicar novas migrações. Não marque alterações desconhecidas como aplicadas.
2. Confirme RLS, grants e privacidade do bucket contra os testes. Aplique as migrações revisadas ao Supabase correto por uma sessão autorizada. Inspecione o plano antes de executá-lo; nunca use `db reset --linked` em produção.
3. Publique `patient-intake`, `patient-admin`, `patient-portal` e `admin-invite` com `verify_jwt=true`. Os segredos padrão ficam no runtime. Verifique o funcionamento das funções antes de liberar o frontend.
4. Configure as duas variáveis públicas no ambiente Vercel correspondente e publique o commit pela integração Git. O build é `npm run build`, instalação `npm ci --no-fund` e saída `dist`. Node.js deve usar 24.x.
5. No Auth do Supabase, confira Site URL, lista exata de redirecionamentos de recuperação e MFA TOTP. Cadastros públicos de contas administrativas devem permanecer desabilitados. Não envie emails de teste a terceiros.
6. Na homologação, execute um cadastro sintético com e sem imagem; teste erros, cotas e duplicação. Confirme que visitante, usuário comum e administrador sem MFA não conseguem ler, excluir ou obter fotos. Administrador com segundo fator deve conseguir apenas as ações previstas.
7. Confirme os headers HTTP, navegação direta nas rotas e ausência de erros de CSP. O rewrite SPA original para `/index.html` foi preservado. A CSP bloqueia scripts externos; recursos como toolbar de preview precisam de revisão específica, sem liberar curingas.

Não use dados clínicos reais nos testes. A publicação está concluída somente após essa verificação no ambiente publicado.

## Gestão de Administradores

Entre em **Minha área** com o segundo fator. No **Painel da equipe**, abra **Gestão de Administradores**. Somente o superadministrador vê o botão e pode usar as operações abaixo.

1. Confira a identidade da pessoa e digite o e-mail dela. Use **Adicionar administrador** e confira o endereço na confirmação. A permissão inclui leitura, edição e exclusão de registros clínicos e acesso à Central de Treinamento. Contas de paciente, revisores independentes e e-mails sem confirmação não podem ser promovidos.
2. Se a conta ainda não existir, confirme **Enviar convite**. A pessoa segue o link, cria a senha e avisa o responsável. Volte a adicionar o mesmo e-mail depois da confirmação. O convite por si só não libera dados. O novo administrador precisa configurar o autenticador e confirmar o código.
3. **Suspender** bloqueia o acesso administrativo. **Reativar** restaura esse acesso. **Remover** retira a permissão e preserva a conta e o histórico. A conta principal não oferece essas ações. Se a lista mudar em outra aba, atualize e confira a pessoa antes de repetir.
4. Confira **Último acesso** (último login no Auth), o estado do autenticador TOTP e o **Histórico de alterações**. O histórico mostra data e hora locais, ação, destino e responsável. O botão para carregar alterações anteriores exibe até 20 eventos por vez.

### Ativação e verificação

O operador do banco configura a primeira conta uma única vez, fora do código público. Após aplicar a migração `admin_management`, valide o UUID de um administrador existente, ativo, com e-mail confirmado e TOTP verificado. Na mesma transação, marque apenas esse UUID como `superadmin` em `private.admin_users`, renove `revision` e registre `bootstrap` em `private.admin_events` com o identificador e o e-mail da conta. Se já houver um superadministrador, interrompa a operação. Não inclua dados reais no repositório. Não altere o campo interno `auth.users.is_super_admin`.

Configure o [SMTP do Supabase Auth](https://supabase.com/docs/guides/auth/auth-smtp) antes de convidar endereços externos e inclua `https://tecido-no-app-inky.vercel.app/redefinir-senha` nos redirecionamentos permitidos. A função `admin-invite` usa esse destino fixo. O limite local é de uma tentativa por endereço em cinco minutos e dez por hora no total, incluindo falhas. O provedor pode aplicar limites adicionais. O registro de envio indica que o serviço aceitou o pedido. Confira a entrega com o destinatário. Uma solicitação sem resultado registrado exige verificar o histórico antes de repetir.

A gestão exige uma sessão ativa com MFA no servidor. As políticas consultam a autorização atual por UUID a cada nova operação. Ao suspender ou remover, o banco bloqueia novas consultas administrativas inclusive com o token anterior. O painel aberto verifica o acesso ao recuperar o foco e a cada 30 segundos enquanto visível. Arquivos já baixados não podem ser recuperados. Se houver suspeita de comprometimento, encerre também as sessões no Auth antes de reativar. Na homologação use somente contas sintéticas e teste suspensão, revogação, recusa de convites sem MFA e proteção da conta principal.

## Proteção do repositório

Na inspeção de 19/10/2026, `main` apontava para `a77f40798b7feb5e0c0a4b88e060fd750940fe71`, estava com `protected=false` e sem rulesets. O endpoint detalhado de proteção retornou `403 Resource not accessible by integration`; esta integração não administra essas configurações.

Depois de a CI executar e seus nomes serem registrados no GitHub, o proprietário deve proteger `main`: exigir pull request, revisão independente, resolução de conversas e os checks `quality` e `database-security`; restringir force push e exclusão. Revise exceções de bypass. Dependabot abre atualizações semanais de npm e Actions, que continuam sujeitas à revisão. Essa configuração de conta não é aplicada pela presença dos arquivos no repositório.
