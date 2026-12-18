# Proof of Run · Build Your Bridge (Stellar Chile, entrega 20-dic-2026 23:59)

## La idea en una frase
Apuestas tu propia plata a una meta de running ("40 km antes del 20"). Queda en un escrow de Trustless Work en Stellar.
Corres, subes el archivo de tu carrera, y tu teléfono genera una prueba de conocimiento cero de que cumpliste, **sin que
tu ruta salga del teléfono**. Si cumples, la plata vuelve; si no, va a la causa que elegiste o al pozo de tu club.

## Decisiones (Vicente, 11-dic)
- Alcance: base + ZK. Si sobra tiempo: rendimiento en Blend, clubes, crear el desafío desde Claude (AgentPey).
- Si fallas: a elección, una causa (desafío solo) o el pozo de quienes cumplen (desafío de club).
- Sin API de Strava (pide suscripción): se sube el GPX/FIT exportado (Strava gratis, Garmin, Apple).

## Cómo funciona
1. **Crear desafío**: meta en km, plazo, monto en USDC (testnet), destino si fallas, testigo (amigo o club).
   Se despliega un escrow de Trustless Work con el monto.
2. **Correr y subir el archivo**: el navegador lee el GPX/FIT, revisa ritmo y saltos (anti auto/bici), toma N puntos y
   genera la prueba ZK (circom + Groth16, en el navegador). Entradas públicas: meta en metros, ventana de tiempo,
   compromiso (Poseidon) del recorrido. Privadas: los puntos.
3. **Verificar en Stellar**: un contrato Soroban verifica la prueba (BN254, Protocolo 25+) y deja constancia del
   desafío cumplido. La ruta nunca se publica.
4. **Liberar**: con la constancia, el escrow libera al corredor. Vencido el plazo sin constancia, el testigo resuelve
   hacia la causa o el pozo.
5. **Entrar sin frase semilla**: passkeys (Passkey Kit), con Freighter/Varial como alternativa.

## Límites honestos
- La ZK prueba lo que dice el archivo, no que el archivo sea real: por eso existe el testigo y los chequeos de ritmo.
- Todo en testnet.

## Por resolver en la implementación
- Roles de Trustless Work para "falla → causa" (resolver de disputa vs. receptor) y si aceptan direcciones C (passkeys).
- Groth16 (circom, ZK de verdad) vs. UltraHonk de Noir (el verificador de Soroban disponible es la variante no-ZK).

## Entregables de la hackathon
Repo público en GitHub con README, pitch deck, video demo. Perfil de builder en Stellar Passport con GitHub conectado e
inscripción en la hackathon (los hace Vicente).

## Calendario
- 11–12: circuito ZK + verificador en testnet (lo más riesgoso primero).
- 13–14: escrow Trustless Work (crear, liberar, resolver).
- 15–16: app web (crear desafío, subir carrera, prueba en el navegador), passkeys.
- 17: Vicente corre y sube su carrera real; corrida de punta a punta en testnet.
- 18–19: README, pitch deck, video.
- 20: entrega.

## Lo que hace Vicente
- Stellar Passport: entrar, conectar GitHub, perfil de builder, unirse a Build Your Bridge.
- Trustless Work: pedir la API key de testnet en su dApp (Settings → API Keys).
- Correr y exportar el GPX de la carrera.
- OK para publicar el repo.
