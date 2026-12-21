import Hero from '../components/Hero';
import Sinais from '../components/Sinais';
import Cuidados from '../components/Cuidados';
import Produto from '../components/Produto';
import Classificacao from '../components/Classificacao';
import FAQ from '../components/FAQ';

import hero from '../assets/img/pes.jpeg';
import cuidepe from '../assets/img/cuidepe.jpg';
import produto from '../assets/img/produto.jpg';

export default function Home() {
  return (
    <>
      <Hero heroImg={hero} />
      <Sinais />
      <Cuidados cuidepeImg={cuidepe} />
      <Produto produtoImg={produto} />
      <Classificacao />
      <FAQ />
    </>
  );
}
