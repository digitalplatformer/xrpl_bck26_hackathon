// 市内の避難所ごとの架空の給付・換金記録。
// 財源は市の自主財源（市分MPT）と子ども基金（基金分MPT）の2つ（spec/layers/00・03・04）。
// デモの値（基本量・寄付・自主財源・補充・倍率・避難所・市民）は3画面で共有する（../shelter-demo-data.js。spec/layers/08）。額はすべて USD（1 MPT ＝ 1 USD）で小数2桁
(() => {
  const D = window.shelterDemo;
  const SH = D.shelters;                                   // S01 第一小学校（南部地区）・S02 中央公民館（中央地区）・S03 北部体育館（北部地区）
  const shelterIndex = id => SH.findIndex(s=>s.id===id);
  const shelters = () => partners.filter(p=>p.role==='避難所');
  const vendors = ['事業者X','事業者Y'];
  const initialPartners = [
    ...SH.map(s=>({name:s.name,role:'避難所',delegated:true})),
    ...vendors.map(name=>({name,role:'事業者'}))
  ];
  let partners=initialPartners.map(p=>({...p}));
  // この画面で市の職員が出した給付エスクロー（画面上だけ。台帳には送らない）。{pid, s, date：対象日, created：出した日}。ページを読み直すと消える
  const issued=[];
  // 市民 6人（C01〜C06。08）。shelter は避難所の並び（0〜2）に直す
  const roster = D.initialPeople().map(p=>({...p,shelter:shelterIndex(p.shelter)}));
  const views = {overview:'支援状況トップ', people:'避難者の給付', cash:'事業者の換金', expiry:'給付と期限・回収', purchases:'注文と換金支払い', payments:'市から事業者への換金支払い', partners:'避難所・事業者の登録'};

  const ITEMS = D.items;
  const DAILY = D.daily;                     // 市分の1日の基本量（1 USD）
  const FUND_RATE = D.fundRate, FUND_ITEMS = D.fundItems;
  const fmt = D.fmt;                         // 額は小数2桁（1.00）
  const round2 = D.round;
  const sum = values => values.reduce((a,b)=>a+b,0);
  const rateText = rate => rate+'倍';        // 1倍・1.5倍・2倍
  // 被害オラクルが地区ごとに書く被害スコア（0〜100。07）。値と地区の形はデモ用の架空のもの（下に敷く実在の地図の川に沿わせただけ）。
  // 座標は緯度・経度。地区は8つ。川に近いほどスコアが高い。スコアは台帳（Price Oracle）には書かない（07。2026-12-10）
  // 避難所のある3地区のスコアは共有のデモの値（D.shelters の score）を使う
  const AREAS = [
    {name:'北西地区',score:15,area:[[35.65348,139.53602],[35.6548,139.54684],[35.65568,139.55659],[35.64469,139.55442],[35.64689,139.54468],[35.64645,139.53602]]},
    {name:'北部地区',score:22,area:[[35.65568,139.55659],[35.65612,139.56633],[35.65542,139.57716],[35.64117,139.57824],[35.64381,139.56633],[35.64469,139.55442]]},
    // 中央地区だけ、12月6日に被害スコアが上がる（47 中 → 74 大）。倍率が交換の時点の被害で決まることを見せるため（2026-12-08 ユーザー指示）。
    // 12月3日〜5日は3つの避難所が小・中・大にそろって見えるよう、上がる日を12月6日（12月5日の発注分の交換の日）にした（2026-12-10。08「デモの規模」）
    {name:'中央地区',score:47,history:[[6,74]],area:[[35.65542,139.57716],[35.65524,139.5869],[35.65454,139.59664],[35.63677,139.59448],[35.63809,139.58582],[35.64117,139.57824]]},
    {name:'東部地区',score:31,area:[[35.65454,139.59664],[35.65392,139.60638],[35.6526,139.61613],[35.63149,139.61613],[35.63545,139.60638],[35.63677,139.59448]]},
    {name:'西部地区',score:55,area:[[35.64645,139.53602],[35.64689,139.54468],[35.64469,139.55442],[35.6387,139.55226],[35.64073,139.5436],[35.64205,139.53602]]},
    {name:'川西地区',score:74,area:[[35.64469,139.55442],[35.64381,139.56633],[35.64117,139.57824],[35.62753,139.57066],[35.62973,139.5685],[35.63413,139.56416],[35.6387,139.55226]]},
    {name:'南部地区',score:86,area:[[35.64117,139.57824],[35.63809,139.58582],[35.63677,139.59448],[35.62075,139.59231],[35.62313,139.58149],[35.62753,139.57066]]},
    {name:'川東地区',score:63,area:[[35.63677,139.59448],[35.63545,139.60638],[35.63149,139.61613],[35.61477,139.61613],[35.61873,139.60314],[35.62075,139.59231]]}
  ];
  // 被害区分と倍率（03「倍率」・07）：小（0〜39）＝1、中（40〜69）＝1.5、大（70以上）＝2
  const levelOf = score => D.levelOf(score);
  const LEVELS = D.levels.map(l=>l[0]);      // ['小','中','大']
  // 避難所がある地区（避難所の役割の証明に書く）と、地図上の位置
  const SHELTER_AT = SH.map(s=>{const area=AREAS.findIndex(a=>a.name===s.district);AREAS[area].score=s.score;return {area}});
  // 地区の文字は地区の中ほど。避難所のある地区は文字を少し北へ寄せ、避難所の印をその下に置く（文字と印を重ねない）
  const centerOf=a=>[0,1].map(k=>a.reduce((t,p)=>t+p[k],0)/a.length);
  SHELTER_AT.forEach(x=>{const [lat,lng]=centerOf(AREAS[x.area].area);AREAS[x.area].label=[lat+.0022,lng];x.at=[lat-.0024,lng-.0065]});
  // 東部・川東地区の文字は、隣の避難所の名前（英語では長い）と重ならないよう東に寄せる
  [[3,[0,.007]],[7,[-.0015,.004]]].forEach(([i,[dy,dx]])=>{const [lat,lng]=centerOf(AREAS[i].area);AREAS[i].label=[lat+dy,lng+dx]});
  // 倍率は避難所ごと。その避難所がある地区の被害区分で決まる
  // 被害スコアは日によって変わる（被害オラクルの履歴。spec/layers/03・07）。history：[その日から, スコア]。date は12月の日
  const scoreAt=(a,date)=>(a.history||[]).reduce((v,[from,score])=>date>=from?score:v,a.score);
  const districts = SHELTER_AT.map(x=>({...AREAS[x.area],at:x.at}));
  // 避難所の、その日の被害区分と倍率
  const levelAt=(s,date)=>levelOf(scoreAt(AREAS[SHELTER_AT[s].area],date));
  // 交換の取引（避難所 → 事業者）は、19:00 に注文した翌朝、物資が届いたときに台帳に入る。納品先の避難所は交換の取引の Memo の避難所ID で決め、
  // 倍率はその取引が台帳に入った時点の被害で決まる。換金のときに市町村のサービスが Memo を確かめる（2026-12-10 ユーザー決定）
  const exchangeDate=x=>x.day+3;
  const rateOf=x=>levelAt(x.shelter,exchangeDate(x)).rate;
  const cityBudget = D.cityBudget;           // 自主財源用に送る RLUSD（60）
  // 子ども基金の寄付（2件。各 20 RLUSD、基金分 MPT 各 10）。寄付者と市が署名する寄付の Batch で、基金の受け取り用が RLUSD と基金分 MPT を受け取る。
  // 寄付者には返さない。換金されなかった分の RLUSD は基金の受け取り用に残る（spec/layers/03）
  const donations = D.donations;
  const donatedRlusd = sum(donations.map(d=>d.rlusd));     // 40
  const fundIssued = sum(donations.map(d=>d.fundMpt));     // 20


  const scenes = [
    {date:3, day:1},
    {date:4, day:2},
    {date:5, day:3},
    {date:9, day:7}
  ];
  const lastStayDate = r => Number(r.until.match(/12月(\d+)日/)[1]);
  // 給付エスクローは12月3日〜5日の3日分まで（在所の期限が早い人はそこまで）
  const daysOf = r => Math.max(0,Math.min(3,lastStayDate(r)-2));
  // 市の合成記録。3日・4日・5日の申告をもとに19時に発注（翌朝に届いて交換・換金）。9日は申告記録なし。
  // 佐藤一郎（C02）は一度も申告しない（給付の失効を見せるため。08）
  const dailyRequests = {
    3:Object.fromEntries(roster.filter(r=>r.order).map(r=>[r.id,r.order])),
    4:{p1:{water:2,food:1},p3:{diaper:2,food:1},p5:{food:2},p6:{diaper:1,water:1}},
    5:{p1:{water:2},p3:{diaper:1},p5:{water:1},p6:{food:1}}
  };
  const residentsAt=(s,date)=>roster.filter(r=>r.shelter===s && date<=lastStayDate(r)).length;
  // 給付用への補充（市分MPT。1回 D.grantRefill ＝ 6）。12月3日の受付の前に、その避難所で受け付ける人の給付（日数分）が入るまで補充する。
  // 第一小学校は4人で10日分が要るので2回（12）、ほかは1回（6）。計 24 × 最大の倍率2 ＝ 48 ≤ 自主財源 60
  const refillCount = SH.map((_,s)=>Math.ceil(sum(roster.filter(r=>r.shelter===s).map(r=>daysOf(r)*DAILY))/D.grantRefill));

  // 1〜3日目の19:00の発注を再現する（04の規則：基金は受付順に枠まで、本人の市分で払えない人は含めない、2者で等分し端数は交互）。
  // 基金分の配分（03「基金分の配分」・08。Q22 はこの形で決着）：12月3日の受付の後、在所者数に比例して配る（1人 D.fundPerPerson ＝ 2）。
  // 第一小学校4人 8・中央公民館1人 2・北部体育館1人 2 ＝ 12。残りの 8 は基金の受け取り用に残し、枠が減った避難所に、減った分を補充する（交換の翌朝）。
  // 元になった寄付のIDは、基金の受け取り用の基金分MPTを古い寄付から順に使ったとみなして書く（表示のための約束）
  const sim = (() => {
    const rows=[], fundMoves=[], included={}; let turn=0;
    const fundLeft=SH.map(()=>0);
    let reserve=fundIssued;
    const queue=donations.map(d=>({id:d.id,left:d.fundMpt}));
    const take=amount=>{const ids=[];let a=amount;for(const q of queue){if(a<=0)break;const t=Math.min(q.left,a);if(t>0){q.left=round2(q.left-t);a=round2(a-t);ids.push(q.id)}}return ids};
    const move=(date,s,kind,want)=>{const amount=round2(Math.min(want,reserve));if(amount<=0)return;
      reserve=round2(reserve-amount);fundLeft[s]=round2(fundLeft[s]+amount);fundMoves.push({date,s,kind,amount,from:take(amount),residents:residentsAt(s,date)})};
    SH.forEach((_,s)=>move(3,s,'配分',residentsAt(s,3)*D.fundPerPerson));
    // 本人の手元の市分（完了した給付のうち、まだ使っていない額）。市町村の記録は12月3日から始まるので、共有データの balance（前日までの残り）は使わない
    const held=Object.fromEntries(roster.map(r=>[r.id,0]));
    [1,2,3].forEach(day=>{
      const date=day+2, usedToday=SH.map(()=>0);
      included[day]={};
      SH.forEach((_,s)=>{
        const items={}, shares=[];
        roster.filter(r=>r.shelter===s && dailyRequests[date]?.[r.id] && day<=daysOf(r)).forEach(r=>{
          const order=dailyRequests[date][r.id];
          let fund=0, cost=0; const fundItems={};
          for(const [k,q] of Object.entries(order)){
            const c=q*ITEMS[k][1]; cost+=c;
            if(FUND_ITEMS[k]){const f=round2(Math.max(0,Math.min(c*FUND_RATE,fundLeft[s]-fund)));fundItems[k]=f;fund+=f}
          }
          const own=round2(cost-fund);
          if(own>held[r.id]+DAILY)return;       // 本人の市分で払えない人の申告は含めない（その日の給付は失効する）
          fundLeft[s]=round2(fundLeft[s]-fund); usedToday[s]=round2(usedToday[s]+fund);
          held[r.id]=round2(held[r.id]+DAILY-own);
          included[day][r.id]=own;
          shares.push({id:r.id,order,fundItems});
          for(const [k,q] of Object.entries(order))items[k]=(items[k]||0)+q;
        });
        for(const [k,n] of Object.entries(items)){
          const split=vendors.map(()=>Math.floor(n/vendors.length));
          for(let r=0;r<n%vendors.length;r++){split[turn%vendors.length]++;turn++}
          // 1個ずつ受付順に並べ、事業者の割り当て数だけ先頭から取る
          const units=shares.flatMap(sh=>Array.from({length:sh.order[k]||0},()=>({id:sh.id,fund:(sh.fundItems[k]||0)/sh.order[k]})));
          let at=0;
          split.forEach((qty,v)=>{
            if(!qty)return;
            const mine=units.slice(at,at+qty); at+=qty;
            const people={}, fundBy={}, qtyBy={};
            // fundBy・qtyBy：人ごとの基金分と個数（個人のページの「使った先」で、市分と基金分を分けて見せる）
            mine.forEach(u=>{people[u.id]=round2((people[u.id]||0)+ITEMS[k][1]-u.fund);fundBy[u.id]=round2((fundBy[u.id]||0)+u.fund);qtyBy[u.id]=(qtyBy[u.id]||0)+1});
            const fund=round2(mine.reduce((t,u)=>t+u.fund,0));
            // id は配達ID（発注日＋避難所＋事業者）。交換の Batch と市民の代金の Payment の Memo に入る
            rows.push({id:'D-12'+String(date).padStart(2,'0')+'-'+(s+1)+'XY'[v],day,shelter:s,vendor:v,item:k,qty,
              fund,city:round2(qty*ITEMS[k][1]-fund),people,fundBy,qtyBy,served:[...new Set(mine.filter(u=>u.fund>0).map(u=>day+'-'+u.id))]});
          });
        }
      });
      // 交換の翌朝：枠が減った避難所に、減った分を補充する。割引の受付の終わり（12月6日）の後に発注はないので、3日目の分は補充しない
      if(day<3)SH.forEach((_,s)=>{if(usedToday[s]>0)move(date+1,s,'補充',usedToday[s])});
    });
    return {rows,fundMoves,included};
  })();
  const ledger = sim.rows;

  const people=roster.map(r=>({...r}));

  // 「本日」は実際の今日ではなく、デモの場面の日付（避難所・受益者アプリと同じく、デモの時間で動かす。2026-12-07 ユーザー指示）
  // 場面を押すとその日が本日になる。表示日の欄で別の日を選ぶと、本日から見た過去・予定日の記録を見る
  const sceneDates=scenes.map(scene=>'2026-12-'+String(scene.date).padStart(2,'0'));
  const dateInput=document.querySelector('#view-date');
  dateInput.min=sceneDates[0]; dateInput.max=sceneDates[sceneDates.length-1];
  let demoToday=sceneDates[2];
  const today=()=>demoToday;
  let selectedDate=demoToday, stage=sceneDates.indexOf(selectedDate);
  let paymentPeriod="cumulative";
  const editsByDate=new Map();
  function selectDate(value) {
    if(!value){dateInput.value=selectedDate;return}
    editsByDate.set(selectedDate,{partners});
    selectedDate=value;
    stage=sceneDates.indexOf(value);
    const edits=editsByDate.get(value);
    partners=edits?.partners ?? initialPartners.map(p=>({...p}));
    render();
  }
  const content = document.querySelector('#content');
  const menu = document.querySelector('#menu');
  const escape = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const note = text => '<p class="note">'+text+'</p>';
  const section = (title,body) => '<section class="section"><div class="section-head"><h2>'+title+'</h2></div><div class="section-body">'+body+'</div></section>';
  const link = (route,label) => '<a href="#'+route+'">'+label+'</a>';
  // hidden：見出しを画面には出さず、読み上げとフォーカスの行き先には残す
  const header = (title,sub='',hidden=false) => '<header class="page-head'+(hidden?' visually-hidden':'')+'"><div><h1 tabindex="-1">'+title+'</h1>'+(sub?'<p>'+sub+'</p>':'')+'</div></header>';
  // value は表示する文字（額は fmt、人数・件数はそのまま）
  const facts = items => '<dl class="summary facts">'+items.map(([label,value,unit,detail=''])=>'<div class="card stat"><dt>'+label+'</dt><dd>'+(detail?'<span class="grant-total">':'')+value+'<small>'+unit+'</small>'+(detail?'</span>':'')+detail+'</dd></div>').join('')+'</dl>';
  const rateLabel = x => rateText(rateOf(x));
  // lg：行ごとのトランザクション（「台帳の記録」の列。デモ用の操作で表示したときだけ見える。shared/ledger.js）
  // names：英語表示のときだけ折り返してよい名前の列（避難所名など。英訳は語の切れ目で折り返せる。和文の短い値は折り返さない）
  function table(columns,rows,numeric=[],layout='',lg=null,names=[]) {
    const attr = i => numeric.includes(i)?' class="n"':'';
    const lgHead = lg&&window.demoTxCell ? '<th scope="col" class="lg">' + window.demoLedgerHead + '</th>' : '';
    const lgCell = r => lg&&window.demoTxCell ? '<td class="lg">'+(window.demoTxCell(lg[r])||'—')+'</td>' : '';
    // 台帳の列を足す表では、短い値（ID・名前・品目と数など）を折り返さない。列が増えて狭くなっても「おむ／つ」のように割れないように
    const short = v => lg && String(v).replace(/<[^>]*>/g,'').length<=12;
    const tdAttr = (i,v) => { const c=[numeric.includes(i)?'n':'',short(v)?'nw':'',names.includes(i)?'name':''].filter(Boolean).join(' '); return c?' class="'+c+'"':''; };
    return '<div class="table-wrap"><table class="'+layout+'"><thead><tr>'+columns.map((v,i)=>'<th scope="col"'+attr(i)+'>'+v+'</th>').join('')+lgHead+'</tr></thead><tbody>'+rows.map((row,r)=>'<tr>'+row.map((v,i)=>'<td'+tdAttr(i,v)+'>'+v+'</td>').join('')+lgCell(r)+'</tr>').join('')+'</tbody></table></div>';
  }
  // 市分の給付エスクローを1日ずつ数える。その日の発注に申告が含まれた人の分は 19:00 に完了（EscrowFinish）、含まれなかった分は期限の後に失効する
  function grants(p) {
    const now=scenes[stage].day;
    return Array.from({length:daysOf(p)},(_,i)=>{
      const day=i+1, closed=day<now, own=sim.included[day]?.[p.id];
      const done=closed && own!==undefined;
      return {label:'12月'+(day+2)+'日分',day,amount:DAILY,used:done?own:0,
        state:closed ? done?'完了':'失効' : day>now?'開始前':'利用可能'};
    });
  }
  function totals(rows) {
    const amount=sum(rows.map(x=>x.amount)), used=sum(rows.map(x=>x.used));
    const expired=sum(rows.filter(x=>x.state==='失効').map(x=>x.amount));
    const pending=sum(rows.filter(x=>x.state==='開始前'||x.state==='利用可能').map(x=>x.amount));
    // 受け取った後に使われなかった残高（手元の残高）は回収しない。被災者に返還を求めないため（spec/layers/03）
    return {amount:round2(amount),used:round2(used),expired:round2(expired),pending:round2(pending),held:round2(amount-used-expired-pending)};
  }
  // 19:00に発注した分は翌日に届き、受け取った日に事業者が換金する。表示日より前の発注分はすべて換金済み
  const ordered = () => ledger.filter(x=>x.day<scenes[stage].day);
  // 換金済み：交換が表示日より前の日なら換金済み。表示日に交換した分は、事業者の換金の申請を「事業者の換金」で換金するまで未換金（cashApproved は配達ID）
  const cashApproved=new Set();
  const cashed = () => ordered().filter(x=>exchangeDate(x)<scenes[stage].date||cashApproved.has(x.id));
  const pendingCash = () => ordered().filter(x=>exchangeDate(x)>=scenes[stage].date&&!cashApproved.has(x.id));
  const paidDate = day => '12月'+(day+3)+'日';
  const inPeriod = rows => paymentPeriod==='daily'?rows.filter(row=>exchangeDate(row)===scenes[stage].date):rows;
  const fundPaidOf = rows => round2(sum(rows.map(x=>x.fund*rateOf(x))));
  const cityPaidOf = rows => round2(sum(rows.map(x=>x.city*rateOf(x))));
  const paidOf = rows => round2(fundPaidOf(rows)+cityPaidOf(rows));
  function payout(rows) {
    return {city:round2(sum(rows.map(x=>x.city))),fund:round2(sum(rows.map(x=>x.fund))),
      cityPaid:cityPaidOf(rows),fundPaid:fundPaidOf(rows),paid:paidOf(rows)};
  }
  // ---------- 台帳の記録（「台帳の記録を表示する」のときだけ出す。shared/ledger.js） ----------
  // from → to はお金・証明が動く向き、by は実際に送る人
  const ACC={issuer:'市の発行用',city:'市の自主財源用',fund:'基金の受け取り用',keeper:'キーパー',donor:'寄付者の寄付用',grant:s=>SH[s].name+'の給付用'};
  // 避難所ごとの給付用：補充・給付エスクローに入れた額・失効で戻った額・残高
  function grantAccounts(){
    return SH.map((sh,s)=>{
      const mine=people.filter(p=>p.shelter===s);
      const refilled=refillCount[s]*D.grantRefill;
      const extra=issuedNow().filter(x=>x.s===s).length*DAILY;
      const escrowed=round2(sum(mine.map(p=>daysOf(p)*DAILY))+extra);
      // この画面で出した給付も、対象日を過ぎれば失効して戻る
      const returned=round2(sum(mine.map(p=>totals(grants(p)).expired))+issuedNow().filter(x=>x.s===s&&x.date<scenes[stage].date).length*DAILY);
      return {s,name:sh.name,refills:refillCount[s],refilled,escrowed,returned,balance:round2(refilled-escrowed+returned)};
    });
  }
  // 表示日までにこの画面で出した給付
  const issuedNow=()=>issued.filter(x=>x.created<=scenes[stage].date);
  // 給付を出せる対象日：表示日から在所の期限まで。受付で作った日（12月3日〜）と、この画面で出した日は除く（1日1本）
  function grantDates(i){
    const p=people[i], from=scenes[stage].date, autoEnd=2+daysOf(p), out=[];
    for(let d=from;d<=lastStayDate(p);d++)if(d>autoEnd && !issuedNow().some(x=>x.pid===p.id&&x.date===d))out.push(d);
    return out;
  }
  const dateOptions=i=>{const ds=grantDates(i);return ds.length?ds.map(d=>'<option value="'+d+'">12月'+d+'日分</option>').join(''):'<option value="">出せる日がありません</option>'};
  // 給付を出す（市の職員の操作）：避難者と対象日を選び、その避難所の給付用から市分MPTの給付エスクローを作る
  function grantForm(){
    const now=scenes[stage].date;
    const candidates=people.map((p,i)=>({p,i})).filter(({p})=>now<=lastStayDate(p));
    if(!candidates.length)return section('給付を出す',note('在所者がいません'));
    const first=candidates.find(({i})=>grantDates(i).length)||candidates[0];
    const accounts=grantAccounts();
    const rows=issuedNow().map(x=>{const pi=people.findIndex(p=>p.id===x.pid);
      const state=x.date<now?'失効（キーパーが給付用に戻す）':x.date===now?'利用可能':'開始前';
      return [link('people/'+pi,escape(people[pi].name)+'さん'),escape(SH[x.s].name),'12月'+x.date+'日分',state]});
    const lg=issuedNow().map(x=>[{t:'EscrowCreate',from:ACC.grant(x.s),to:escape(people.find(p=>p.id===x.pid).name)+'さん',
      by:'市のサービスが送る（FinishAfter 12月'+x.date+'日 0:00、CancelAfter 12月'+(x.date+1)+'日 0:00）'}]);
    return section('給付を出す',
      '<form class="grant-form" data-grant>'+
        '<label class="field">避難者<select name="person">'+candidates.map(({p,i})=>'<option value="'+i+'"'+(i===first.i?' selected':'')+'>'+escape(p.name)+'さん（'+escape(SH[p.shelter].name)+'・在所の期限 '+p.until+'）</option>').join('')+'</select></label>'+
        '<label class="field">対象日<select name="date">'+dateOptions(first.i)+'</select></label>'+
        '<p class="grant-form-amount">給付額 <strong class="num">'+fmt(DAILY)+'</strong> <small>市分MPT（1日の基本量）</small></p>'+
        '<button class="pill">給付エスクローを作る</button>'+
        '<p class="grant-form-error" role="alert" hidden></p>'+
      '</form>'+
      note('その避難所の給付用から作る（給付用の残高 '+accounts.map(a=>escape(a.name)+' '+fmt(a.balance)).join('、')+'）。対象日の 19:00 の発注に含まれなければ、期限の後にキーパーが給付用に戻す。')+
      (rows.length?table(['避難者','避難所','対象日','状態'],rows,[],'',lg,[1]):''));
  }
  function usableAmount(rows) {
    if(stage===3)return 0;
    return sum(rows.filter(g=>g.state==='利用可能').map(g=>g.amount))+totals(rows).held;
  }
  function overview(){
    const periodButton=(period,label)=>'<button type="button" data-period="'+period+'" aria-pressed="'+(paymentPeriod===period)+'">'+label+'</button>';
    const periods='<div class="payment-periods" role="group" aria-label="支払いの集計期間">'+
      periodButton('cumulative','累計')+periodButton('daily','表示日分')+'</div>';
    const expiryLink=stage===3?link('expiry','失効した給付を見る'):'';
    const cumulative=cashed();
    const rows=inPeriod(cumulative);
    return header(views.overview,'',true)+section('財源から事業者への支払い',periods+paymentFlow(cumulative,rows)+expiryLink)+rateBreakdown(rows)+rateMap()+scoreHistory();
  }
  // 倍率別の内訳（03「画面への影響」）：換金で払った額を、適用した倍率（1・1.5・2）ごと、財源ごとに分ける。期間は流れの図と同じ（累計／表示日分）
  function rateBreakdown(rows){
    if(!rows.length)return '';
    const body=D.levels.map(([level,,rate])=>{const r=rows.filter(x=>rateOf(x)===rate),city=cityPaidOf(r),fund=fundPaidOf(r);
      return ['被害'+level+'の避難所の分（'+rateText(rate)+'）',fmt(city),fmt(fund),fmt(round2(city+fund))]});
    const city=cityPaidOf(rows), fund=fundPaidOf(rows);
    return section('倍率別の支払額（'+(paymentPeriod==='daily'?'表示日分':'累計')+'）',
      table(['適用した倍率','市の自主財源（RLUSD）','子ども基金（RLUSD）','合計（RLUSD）'],[...body,['合計',fmt(city),fmt(fund),fmt(round2(city+fund))]],[1,2,3],'shelter-balances'));
  }
  function purchases(id) {
    const entries=people.flatMap((p,i)=>{
      const used=totals(grants(p)).used;
      return p.shelter===id && used>0?[[link('people/'+i,escape(p.name)+'さん'),fmt(used)]]:[];
    });
    return link('overview','支援状況トップに戻る')+header(escape(shelters()[id].name)+'の注文状況')+
      section('注文に使った市の基本分（'+entries.length+'人分）',entries.length
        ? table(['避難者','使用額（累計・MPT）'],entries,[1]):note('注文記録なし'));
  }
  function residents(id) {
    const p=people[id], g=grants(p), t=totals(g);
    const who=escape(p.name)+'さん', grantAcc=ACC.grant(p.shelter), shelterName=escape(shelters()[p.shelter].name);
    // 給付エスクロー1本ごとの台帳の記録：作成（受付）→ 完了（19:00）か、取消（期限の後。キーパー）
    const grantLg=g.map(x=>[{t:'EscrowCreate',from:grantAcc,to:who,by:'受付の Batch（受付端末が委任で送る）'},
      ...(x.state==='完了'?[{t:'EscrowFinish',from:grantAcc,to:who,by:'19:00 の発注で避難所が送る'}]:[]),
      ...(x.state==='失効'?[{t:'EscrowCancel',from:'期限切れの給付エスクロー',to:grantAcc,by:ACC.keeper+'が送る（権限のない別アカウント）'}]:[])]);
    // 使った先：届いた分の代金（本人の市分）と、同じ配達に払われた基金分
    const uses=ordered().filter(x=>p.id in x.people);
    const useLg=uses.map(x=>[{t:'Payment',from:who,to:shelterName,by:'届いた分の代金（避難所が委任で送る。Memo に配達ID）'},
      {t:'Payment',from:shelterName,to:vendors[x.vendor],by:'交換の Batch。市分'},
      ...(x.fundBy[p.id]?[{t:'Payment',from:shelterName,to:vendors[x.vendor],by:'同じ交換の Batch。基金分'}]:[])]);
    return link('expiry','給付と期限・回収に戻る')+header(p.name+'さんの給付','受付場所　'+shelters()[p.shelter].name+' ／ 在所の期限　'+p.until)+
      facts([['今、注文に使える給付額',fmt(usableAmount(g)),'MPT']])+
      // 給付の行き先（デモの見せ場：使われなかった給付が期限の後に市の給付用に戻る。08 の場面7・9）
      splitFigure('市が用意した給付（'+g.length+'日分）',t.amount,'MPT',[['注文に使った額',t.used],['本人の手元に残った額',t.held],
        ['期限を過ぎて市の給付用に戻った額',t.expired],...(t.pending?[['まだ期限が来ていない額',t.pending]]:[])])+
      section('給付ごとの記録',table(['対象','給付額（MPT）','状態','使用額（MPT）'],g.map(x=>[x.label,fmt(x.amount),x.state,fmt(x.used)]),[1,3],'',grantLg)+
        (t.expired?note('19:00 の発注に含まれなかった日の給付は、期限を過ぎると本人にも避難所にも使えなくなり、誰が送っても市の給付用に戻る。送るのは権限のないキーパー。'):''))+
      section('使った先',uses.length?table(['配達ID','品目','事業者','本人の市分（MPT）','子ども基金（MPT）'],
        [...uses.map(x=>[x.id,ITEMS[x.item][0]+' × '+x.qtyBy[p.id],vendors[x.vendor],fmt(x.people[p.id]),x.fundBy[p.id]?fmt(x.fundBy[p.id]):'—']),
         ['合計','','',fmt(round2(sum(uses.map(x=>x.people[p.id])))),fmt(round2(sum(uses.map(x=>x.fundBy[p.id]))))]],[3,4],'',[...useLg,[]])+
        note('おむつの代金の'+FUND_RATE*100+'％は、子ども基金の基金分MPTから同じ交換の取引で払われる。本人は割引の操作をしない。'):note('注文記録なし'))+
      section('手元に残った給付',table(['残高（MPT）'],[[fmt(t.held)]],[0]));
  }
  // 地区の被害の地図：地区の色＝被害区分（被害スコアから）。丸の印＝避難所で、ある地区の区分がその避難所の換金倍率になる。
  // 倍率の一覧は地図だけに置く（同じ一覧を2か所に置かない）。
  // 下の地図は実在の街（2026-12-08 ユーザー指示「架空の地図はしょぼいので実在の地図に」）。Esri の淡いグレーの地図（地名のラベルなし、キー不要）を
  // ズーム15のタイル（256px 四方の画像）で並べ、地区と避難所は緯度・経度から同じ座標に置く。動かさない地図なので地図のライブラリは使わない。
  // 地名を出さないので、架空の A市として読む。タイルはネットから読むので、読めないときは地の色だけになる
  const MAP_Z=15, MAP_W=2200, MAP_H=1232, MAP_CENTER=[35.6354,139.5765];
  const TILE='https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/';
  const world=([lat,lng])=>{const n=256*2**MAP_Z,r=lat*Math.PI/180;
    return [(lng+180)/360*n,(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n]};
  const MAP_O=(([x,y])=>[x-MAP_W/2,y-MAP_H/2])(world(MAP_CENTER));
  const toMap=ll=>{const [x,y]=world(ll);return [x-MAP_O[0],y-MAP_O[1]]};
  const LV={小:'none',中:'mid',大:'big'};
  // 被害スコアの数字は出さず、区分の言葉で示す（2026-12-08 ユーザー指摘「31 や 63 がぱっと分からない」）。倍率を決めるのは区分
  const damageLabel=score=>'被害'+levelOf(score).level;
  // タイルは1枚の canvas に並べてから、全体をぼかして描く。タイルの中の小さな文字（川や道路の名前）を読めなくし、実在の場所に見えにくくするため
  // （2026-12-08 ユーザー指摘「地図の中の文字で架空の地図ではない感じが出る」）。読んだタイルは取っておき、画面を描き直しても読み直さない
  const MAP_BLUR=2, mapImgs=new Map(), mapBuf=document.createElement('canvas');
  mapBuf.width=MAP_W; mapBuf.height=MAP_H;
  function drawMap(){
    if(!content.querySelector('canvas.map-tiles'))return;
    const b=mapBuf.getContext('2d');
    // 描き直したあとの canvas に描く（読み込み中に画面が替わることがある）
    const paint=()=>{const out=content.querySelector('canvas.map-tiles');if(!out)return;
      const c=out.getContext('2d');c.clearRect(0,0,MAP_W,MAP_H);c.filter='blur('+MAP_BLUR+'px)';c.drawImage(mapBuf,0,0)};
    for(let ty=Math.floor(MAP_O[1]/256);ty*256<MAP_O[1]+MAP_H;ty++)for(let tx=Math.floor(MAP_O[0]/256);tx*256<MAP_O[0]+MAP_W;tx++){
      const key=ty+'/'+tx, at=[tx*256-MAP_O[0],ty*256-MAP_O[1]];
      let img=mapImgs.get(key);
      if(!img){img=new Image();img.src=TILE+MAP_Z+'/'+key;mapImgs.set(key,img);
        img.onload=()=>{b.drawImage(img,...at);paint()}}
      else if(img.complete&&img.naturalWidth)b.drawImage(img,...at);
    }
    paint();
  }
  function rateMap() {
    // 表示日の時点の被害（被害スコアは日によって変わる）
    const date=scenes[stage].date;
    const pct=(v,w)=>(v/w*100).toFixed(3)+'%';
    const pos=ll=>{const [x,y]=toMap(ll);return '--x:'+pct(x,MAP_W)+';--y:'+pct(y,MAP_H)};
    const svg='<svg viewBox="0 0 '+MAP_W+' '+MAP_H+'" aria-hidden="true">'+
      AREAS.map(a=>'<polygon class="district d-'+LV[levelOf(scoreAt(a,date)).level]+'" points="'+a.area.map(ll=>toMap(ll).map(v=>v.toFixed(1)).join(',')).join(' ')+'"/>').join('')+'</svg>';
    // 地区の文字は8つとも同じ形：地区名／被害区分と倍率（2026-12-08 ユーザー指摘「避難所のある地区とない地区で文字の使い方が違う」）。
    // 倍率は地区の被害区分で決まるので、避難所のない地区にも出す。避難所の印には名前だけを添える
    const labels=AREAS.map(a=>{
      const c=a.label||centerOf(a.area), score=scoreAt(a,date), lv=levelOf(score);
      return '<span class="area-label" style="'+pos(c)+'"><span>'+a.name+'</span><b>'+damageLabel(score)+'<span class="num">'+rateText(lv.rate)+'</span></b></span>';
    }).join('');
    const pins=districts.map((d,s)=>{const f=shelters()[s];return f?'<span class="map-pin" style="'+pos(d.at)+'">'+escape(f.name)+'</span>':''}).join('');
    return section('地区の被害と換金倍率 <time class="map-as-of" datetime="'+selectedDate+'">12月'+date+'日時点</time>','<figure class="rate-map"><div class="map-canvas"><canvas class="map-tiles" width="'+MAP_W+'" height="'+MAP_H+'" aria-hidden="true"></canvas>'+svg+labels+pins+'</div>'+
      // 出典は地図の外（地図の中に文字を増やさない）。Esri の利用条件で表示が必要
      '<figcaption class="map-credit" translate="no">Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors</figcaption></figure>');
  }
  // 被害スコアの履歴（07「被害オラクル」）：市のサービスが台帳の外（API）で公開する。足すだけで、過去の行は変えない。
  // version は履歴全体の sha256 で、換金の Memo から参照する。ここの値は見かけだけ。スコアの算出方法（データソースと手法）は未決（Q17）なので出さない
  const scoreText=score=>score.toFixed(1);
  const scoreVersion=date=>{let h=2166136261;for(const c of 'score'+AREAS.map(a=>scoreAt(a,date)).join())h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;return h.toString(16).padStart(8,'0')};
  function scoreHistory(){
    const date=scenes[stage].date;
    const rows=districts.flatMap((a,s)=>[[3,a.score],...(a.history||[])].filter(([from])=>from<=date).map(([from,score])=>{const lv=levelOf(score);
      return [a.name,escape(shelters()[s]?.name||'—'),'12月'+from+'日から',scoreText(score),'被害'+lv.level,rateText(lv.rate)]}));
    return section('被害スコアの履歴（避難所のある地区）',table(['地区','避難所','いつから','被害スコア（0〜100）','被害区分','換金倍率'],rows,[3,5],'score-columns')+
      note('被害スコアは台帳に書かず、市が履歴を公開する（履歴の版 <code translate="no">'+scoreVersion(date)+'…</code>）。換金で払う取引の Memo に、使ったスコア・倍率・履歴の版を残す。'));
  }
  const paymentStatus=()=> '12月'+scenes[stage].date+'日時点の事業者への支払記録なし';
  function paymentList() {
    if(!cashed().length)return note(paymentStatus());
    const rows=vendors.map((name,v)=>{const o=payout(cashed().filter(row=>row.vendor===v));return [link('payments/'+v,name),o.city,o.fund,o.paid]});
    const sums=[1,2,3].map(c=>round2(sum(rows.map(r=>r[c]))));
    return table(['支払先','換金した市の基本分（MPT）','換金した基金分（MPT）','支払額（累計・RLUSD）'],
      [...rows,['合計',...sums]].map(([name,...n])=>[name,...n.map(fmt)]),[1,2,3],'shelter-balances');
  }
  function payments(id) {
    if(id===undefined || !cashed().length)return header(views.payments)+paymentList();
    const rows=inPeriod(cashed()).filter(x=>x.vendor===id);
    const o=payout(rows);
    const datesFor=source=>[...new Set(rows.filter(row=>row[source]>0).map(row=>paidDate(row.day)))].join('・');
    // 避難所 × 換金した日で行を分ける。倍率は交換の時点の被害で決まり、日によって違うことがある
    const byShelter=shelters().flatMap((f,s)=>[...new Set(rows.filter(x=>x.shelter===s).map(x=>x.day))].map(day=>{
      const r=rows.filter(x=>x.shelter===s&&x.day===day);
      return [escape(f.name),paidDate(day),rateLabel(r[0])+'<br><small>被害スコア '+scoreText(scoreAt(AREAS[SHELTER_AT[s].area],exchangeDate(r[0])))+'</small>',fmt(round2(sum(r.map(x=>x.city)))),fmt(round2(sum(r.map(x=>x.fund)))),fmt(paidOf(r))];
    }));
    return link('overview','支援状況トップに戻る')+header(vendors[id]+'への支払い')+
      table(['財源','換金したMPT',paymentPeriod==='daily'?'支払額（表示日分・RLUSD）':'支払額（累計・RLUSD）'],[['市の自主財源',fmt(o.city),fmt(o.cityPaid)],['子ども基金',fmt(o.fund),fmt(o.fundPaid)]],[1,2],'',[
        o.city?[{t:'Payment',from:vendors[id],to:ACC.issuer,by:'換金の Batch（'+datesFor('city')+'）で返却'},{t:'Payment',from:ACC.city,to:vendors[id],by:'市分 × 倍率（Memo に被害スコア・倍率・履歴の版）'}]:[],
        o.fund?[{t:'Payment',from:vendors[id],to:ACC.issuer,by:'換金の Batch（'+datesFor('fund')+'）で返却'},
         {t:'Payment',from:ACC.fund,to:vendors[id],by:'基金分 × 倍率（Memo に被害スコア・倍率・履歴の版）'}]:[]])+
      section('納品先の避難所と倍率',table(['納品先の避難所','換金日','換金倍率','市の基本分（MPT）','基金分（MPT）','支払額（RLUSD）'],byShelter,[2,3,4,5],'day-columns')+
        note('支払額 ＝ 換金したMPT × 納品先の避難所の倍率。払う取引の Memo に、使った被害スコア・倍率・スコアの履歴の版が市の署名つきで残り、後から計算し直せる。'))+
      section('市の基本分の内訳',table(['納品先の避難所','避難者','市の基本分（MPT）'],people.flatMap((p,i)=>{const city=round2(sum(rows.map(row=>row.people[p.id]||0)));return city?[[shelters()[p.shelter].name,link('people/'+i,p.name+'さん'),fmt(city)]]:[]}),[2],'delivery-columns'));
  }
  // 左に全体の額、右に行き先（同じ単位）
  function splitFigure(label,total,unit,branches,extraClass=''){
    const value=n=>'<strong class="num">'+fmt(n)+' <small>'+unit+'</small></strong>';
    return '<figure class="card split-figure '+extraClass+'"><figcaption><span>'+label+'</span>'+value(total)+'</figcaption>'+
      '<ul>'+branches.map(([name,n])=>'<li><span>'+name+'</span>'+value(n)+'</li>').join('')+'</ul></figure>';
  }
  // 被害に応じた支払い（2026-12-08 ユーザーと決定）：出どころ → A市（避難所ごとの内訳 × 倍率）→ 事業者 の1枚の図。
  // 実際の送金は A市の口座から事業者へ。避難所はお金を通さないので、帯は避難所に入れず、A市の箱に出し入れする（2026-12-08 ユーザー指摘「避難所から RLUSD が流れるっぽい」）。
  // 避難所は A市の箱の中の内訳（「○○の分」。根拠は交換の取引の Memo の避難所ID。換金のときに市町村のサービスが確かめる）。帯の出入りの位置を内訳の行の高さにそろえ、どの避難所の分かを追えるようにする。
  // 帯の太さはどこでも実際に払った RLUSD（単位を途中で変えると太さを比べられないため）。帯の色は出どころ（子ども基金／市の自主財源）。
  // 内訳の行は被害区分ごと（なし・中・大の最大3行）。日付ごとにすると、避難の日数だけ行が増えるため（同日 ユーザー指摘）。日ごとの内訳は「注文と換金支払い」の表で見る。
  // 「上乗せ」は仕様書ではやめた居住による上乗せ給付の言葉なので使わない（2026-12-08 ユーザー指摘）
  function paymentFlow(cumulative,rows) {
    const fundPaid=fundPaidOf(rows), cityPaid=cityPaidOf(rows);
    const figure='<figure class="payment-flow card">';
    const sources=[
      {src:'fund',name:'子ども基金',budget:donatedRlusd,spent:fundPaidOf(cumulative),paid:fundPaid},
      {src:'city',name:'市の自主財源',budget:cityBudget,spent:cityPaidOf(cumulative),paid:cityPaid}
    ];
    const sourceBudget=o=>{
      const remaining=round2(o.budget-o.spent);
      return '<span class="flow-name">'+o.name+'</span><strong>'+fmt(o.paid)+' RLUSD</strong><small>支払済み</small>'+
        '<span class="balance-track" aria-hidden="true"><i style="inline-size:'+remaining/o.budget*100+'%"></i></span>'+
        '<small>残額 '+fmt(remaining)+' ／ '+fmt(o.budget)+'</small>';
    };
    // 中央に納品先を収め、帯の太さは左右とも支払総額に合わせる。
    const bodyH=176, GAP=80, Y0=116;
    const H=Y0+bodyH+88;
    const X={src:23,boxL:39,boxR:61,dst:77};
    const at=(y,cls,html)=>'<div class="'+cls+'" style="--y:'+y+'px">'+html+'</div>';
    const body=inner=>'<div class="flow-body" style="--h:'+H+'px;--paid-height:'+bodyH+'px;--x-src:'+X.src+'%;--x-box-l:'+X.boxL+'%;--x-box-r:'+X.boxR+'%;--x-dst:'+X.dst+'%">'+inner+'</div>';
    const payerBox=total=>at(Y0+bodyH/2,'flow-payer-box','<header class="flow-city-total"><h3>A市の支払総額</h3><strong>'+fmt(total)+' <small>RLUSD</small></strong></header>');
    // 支払いがまだない日も、財源と A市の箱は支払いがある日と同じ位置に置く。帯と事業者だけを出さない。2つの財源の間隔 168px は、12/5 の場面の間隔に合わせた（2026-12-09 ユーザー指示）
    if(!fundPaid && !cityPaid)return figure+
      body(payerBox(0)+sources.map((o,i)=>at(Y0+bodyH/2+(i-.5)*168,'flow-source '+o.src,sourceBudget(o))).join(''))+'</figure>';
    const goodsOf=r=>round2(sum(r.map(x=>x.city+x.fund)));
    const part=s=>rows.filter(x=>x.shelter===s);
    const nodes=shelters().map((f,s)=>{const r=part(s),paid=paidOf(r),goods=goodsOf(r);return {s,name:f.name,r,paid,goods,extra:round2(paid-goods)}}).filter(n=>n.paid);
    const sellers=vendors.map((name,v)=>{const r=rows.filter(x=>x.vendor===v),paid=paidOf(r),goods=goodsOf(r);return {v,name,paid,goods,extra:round2(paid-goods)}}).filter(o=>o.paid);
    const total=round2(fundPaid+cityPaid);
    const scale=bodyH/total;
    const band=(x1,y1,x2,y2,h,cls)=>{if(h<=0)return '';const m=(x1+x2)/2;
      return '<path class="'+cls+'" d="M'+x1+' '+y1+'C'+m+' '+y1+' '+m+' '+y2+' '+x2+' '+y2+'V'+(y2+h)+'C'+m+' '+(y2+h)+' '+m+' '+(y1+h)+' '+x1+' '+(y1+h)+'Z"/>'};
    const bar=(x,y,h,cls)=>h>0?'<rect class="'+cls+'" x="'+(x-.6)+'" y="'+y+'" width="1.2" height="'+h+'"/>':'';
    // 端の棒は、2本以上なら GAP をあけて積み、全体を A市の箱の縦の中心にそろえる
    const stack=list=>{let y=Y0+bodyH/2-(total*scale+GAP*(list.length-1))/2;return list.map(o=>{const t=y;y+=o.paid*scale+GAP;return t})};
    const paths=[], bars=[];
    // 財源 → A市：色は財源（R-012）。財源の色はここだけで使う
    const srcTop=stack(sources);let inY=Y0;
    sources.forEach((o,i)=>{const h=o.paid*scale;bars.push(bar(X.src,srcTop[i],h,o.src));paths.push(band(X.src,srcTop[i],X.boxL,inY,h,o.src));inY+=h});
    // A市 → 事業者：払うのは A市なので A市の色。1本を物資代（無地）と倍率で増えた分（斜線）に分ける
    const dstTop=stack(sellers);let outY=Y0;
    sellers.forEach((o,j)=>{let y=dstTop[j];
      [['goods','pay'],['extra','pay-extra']].forEach(([k,cls])=>{const h=o[k]*scale;paths.push(band(X.boxR,outY,X.dst,y,h,cls));outY+=h;y+=h});
      bars.push(bar(X.dst,dstTop[j],o.paid*scale,'payer'))});
    // 斜線は SVG の模様。横は％の座標で引き伸ばされるので、描いたあとに幅を測って打ち消す（fitFlow）
    const svg='<svg class="flow-ribbons" viewBox="0 0 100 '+H+'" preserveAspectRatio="none" aria-hidden="true">'+
      '<defs><pattern id="flow-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="hatch-ground" width="6" height="6"/><rect class="hatch-line" width="2.5" height="6"/></pattern></defs>'+
      paths.join('')+bars.join('')+'</svg>';
    const srcLabels=sources.map((o,i)=>at(srcTop[i]+o.paid*scale/2,'flow-source '+o.src,sourceBudget(o)));
    // 避難所の行：名前と支払額／被害区分の印・区分・倍率と増えた分／物資代と増えた分の横棒。横棒の縮尺は全避難所で共通
    // 期間中に区分が変わった避難所は、区分ごとに倍率と日数を並べる（例：被害中 1.5倍 2日・被害大 2倍 1日）
    const maxPaid=Math.max(...nodes.map(n=>n.paid));
    const items=nodes.map(n=>{
      // 被害区分ごとに、換金した日数をまとめる（区分は換金した日のもの）。区分は3つしかないので、何日続いても、何度変わっても最大3つ。
      // 変化の順番（「中→大」）は書かない。行き来すると列が伸びていくため（2026-12-08 ユーザー指摘）。倍率は区分で決まり、地図に出ているので書かない
      const groups=new Map();
      for(const row of n.r){
        const date=exchangeDate(row);
        const {level,rate}=levelAt(n.s,date);
        if(!groups.has(level))groups.set(level,{rate,days:new Set()});
        groups.get(level).days.add(date);
      }
      const levels=LEVELS.filter(level=>groups.has(level)).map(level=>{
        const {rate,days}=groups.get(level);
        return '<span class="flow-level"><i class="d-'+LV[level]+'"></i><span>被害'+level+'</span><b>'+rateText(rate)+'</b><span>'+days.size+'日</span></span>';
      }).join('');
      return '<li><span>'+escape(n.name)+'</span>'+
        '<strong class="flow-location-total">'+fmt(n.paid)+' <small>RLUSD</small></strong>'+
        '<span class="flow-measure" style="--goods-share:'+(n.goods/maxPaid*100)+'%;--extra-share:'+(n.extra/maxPaid*100)+'%">'+
        '<span class="flow-bar" aria-hidden="true"><i></i><i class="extra"></i></span>'+
        '<small class="flow-part-values"><span><span class="visually-hidden">物資代</span>'+fmt(n.goods)+'</span>'+
        '<span'+(n.extra?'':' class="visually-hidden"')+'><span class="visually-hidden">倍率で増えた分</span>+'+fmt(n.extra)+'</span></small></span>'+
        '<span class="flow-levels">'+levels+'</span></li>'});
    const payer=payerBox(total);
    const detail='<div class="flow-city-detail"><header class="flow-detail-heading"><h4>納品先別の内訳</h4><small class="flow-parts"><span>物資代</span><span>倍率で増えた分</span></small></header><ul class="flow-shelters">'+items.join('')+'</ul></div>';
    const dstLabels=sellers.map((o,j)=>at(dstTop[j]+o.paid*scale/2,'flow-vendor',link('payments/'+o.v,o.name)+'<strong>'+fmt(o.paid)+' RLUSD</strong>'+(o.extra?'<small>うち増えた分 '+fmt(o.extra)+'</small>':'')));
    return figure+body(svg+payer+srcLabels.join('')+dstLabels.join(''))+detail+'</figure>';
  }
  function expiry() {
    // 先頭は2つの数字だけ：給付エスクローに入れた額と、期限を過ぎて給付用に戻った額（下の「避難所ごとの給付用」の合計と同じ）
    const all=people.flatMap(grants), mine=issuedNow();
    const lost=all.filter(g=>g.state==='失効').length+mine.filter(x=>x.date<scenes[stage].date).length;
    const acc=grantAccounts();
    const summary=facts([
      ['給付額',fmt(round2(sum(acc.map(a=>a.escrowed)))),'MPT','<small class="fact-note">給付エスクロー '+(all.length+mine.length)+'本</small>'],
      ['返却額',fmt(round2(sum(acc.map(a=>a.returned)))),'MPT','<small class="fact-note">期限を過ぎて給付用に戻った '+lost+'本</small>']
    ]).replace('summary facts','summary facts expiry-top');
    // 給付が失効した人（名前から個人のページへ。1本ごとの EscrowCancel はそこで見る）
    const expiredPeople=people.map((p,i)=>{const lost=grants(p).filter(x=>x.state==='失効');return {p,i,count:lost.length,amount:round2(sum(lost.map(x=>x.amount)))}}).filter(x=>x.count);
    // 避難所ごとの給付用
    const accounts=grantAccounts();
    const accountRows=[...accounts.map(a=>[escape(a.name),fmt(a.refilled),fmt(a.escrowed),fmt(a.returned),fmt(a.balance)]),
      ['合計',...['refilled','escrowed','returned','balance'].map(k=>fmt(round2(sum(accounts.map(a=>a[k])))))]];
    const accountLg=[...accounts.map(a=>[
      ...Array.from({length:a.refills},()=>({t:'Payment',from:ACC.issuer,to:ACC.grant(a.s),by:'補充 '+fmt(D.grantRefill)+'（市のサービスが発行上限を確かめて送る）'})),
      {t:'EscrowCreate',from:ACC.grant(a.s),to:'在所者',by:'受付の Batch（受付端末が委任で送る。1日1本）'},
      ...(a.returned?[{t:'EscrowCancel',from:'期限切れの給付エスクロー',to:ACC.grant(a.s),by:ACC.keeper+'が送る'}]:[])]),[]];
    return header(views.expiry)+summary+grantForm()+
      (expiredPeople.length?section('給付が失効した人',table(['避難者','避難所','失効した給付（本）','給付用に戻った額（MPT）'],
        expiredPeople.map(x=>[link('people/'+x.i,escape(x.p.name)+'さん'),escape(shelters()[x.p.shelter].name),String(x.count),fmt(x.amount)]),[2,3],'',
        expiredPeople.map(x=>[{t:'EscrowCancel',from:'期限切れの給付エスクロー',to:ACC.grant(x.p.shelter),by:ACC.keeper+'が送る（権限のない別アカウント）'}]),[1])):'')+
      section('避難所ごとの給付用（市分MPT）',table(['給付用','補充した額','給付エスクローに入れた額','失効で戻った額','残高'],accountRows,[1,2,3,4],'shelter-balances',accountLg,[0])+
        note('給付用の残高が、その避難所の受付端末が出せる給付の上限になる。'));
  }
  function partnersView() {
    function registration(role){
      return '<button type="button" class="pill" data-open-register="'+role+'">'+role+'を登録する</button>'+
        '<dialog class="dialog reg-dialog partner-dialog" data-role="'+role+'" aria-label="'+role+'の登録">'+
        '<h2>'+role+'の登録</h2><form data-register="'+role+'"><label class="field">'+role+'名<input type="text" name="name" autocomplete="off" data-1p-ignore required maxlength="60" autofocus></label>'+
        '<div class="dialog-actions"><button type="button" class="pill outline" data-dismiss>キャンセル</button><button class="pill">登録する</button></div></form></dialog>';
    }
    const suppliers=partners.filter(p=>p.role==='事業者');
    // 登録すると、発行用が市分・基金分の保有を許可する（MPTokenAuthorize。03「2種類のMPT」）。説明文ではなく各行の状態として出す（R-046）
    const HOLDS='市分・基金分';
    return header(views.partners)+
      section('避難所（'+shelters().length+'か所）',
        table(['避難所名','保有を許可したMPT','受付端末への委任','操作'],partners.flatMap((p,i)=>{
          if(p.role!=='避難所')return [];
          const action=p.delegated?'解除する':'設定する';
          return [[escape(p.name),HOLDS,p.delegated?'設定済み':'未設定','<button type="button" class="pill small outline" data-delegate="'+i+'" aria-label="'+escape(p.name)+'の委任を'+action+'">'+action+'</button>']];
        }))+registration('避難所'))+
      section('事業者（'+suppliers.length+'者）',
        table(['事業者名','保有を許可したMPT'],suppliers.map(p=>[escape(p.name),HOLDS]))+registration('事業者'));
  }
  // 事業者の換金（03「換金」・06）：事業者が返す MPT（市分・基金分）を照合し、納品先の避難所の倍率を掛けた RLUSD を払う。
  // 市分は自主財源用から、基金分は基金の受け取り用から。払う取引の Memo に被害スコア・倍率・履歴の版を残す。画面上の操作だけで、台帳には送らない
  function cashView(){
    const pending=pendingCash(), done=cashed();
    const scoreOf=x=>scoreText(scoreAt(AREAS[SHELTER_AT[x.shelter].area],exchangeDate(x)));
    const o=payout(done);
    const balances=facts([['自主財源用の残高',fmt(round2(cityBudget-o.cityPaid)),'RLUSD'],['基金の受け取り用の残高',fmt(round2(donatedRlusd-o.fundPaid)),'RLUSD']]);
    const lines=rows=>rows.map(x=>['<span class="nw-id">'+x.id+'</span><br><small>'+ITEMS[x.item][0]+' × '+x.qty+'</small>',escape(SH[x.shelter].name),fmt(x.city),fmt(x.fund),rateLabel(x)+'<br><small>被害スコア '+scoreOf(x)+'</small>',fmt(paidOf([x]))]);
    const total=rows=>['合計','',fmt(round2(sum(rows.map(x=>x.city)))),fmt(round2(sum(rows.map(x=>x.fund)))),'',fmt(paidOf(rows))];
    const cols=['配達ID・品目','納品先の避難所','市分（MPT）','基金分（MPT）','換金倍率','支払額（RLUSD）'];
    // 照合の結果を申請ごとに1行でまとめる（全行が通れば「済み」）
    const checkLine=rows=>{const bad=rows.filter(x=>!ITEMS[x.item]||(x.fund>0&&!FUND_ITEMS[x.item]));
      return '<p class="cash-checks">照合：品目が品目の一覧にある・基金分はおむつの行だけ・納品先は交換の Memo の避難所ID　'+(bad.length?'<b>'+bad.length+'件が通らない</b>':'<b>すべて済み</b>')+'</p>'};
    const batchLg=(v,rows)=>{const c=round2(sum(rows.map(x=>x.city))),f=round2(sum(rows.map(x=>x.fund)));return [
      ...(c?[{t:'Payment',from:vendors[v],to:ACC.issuer,by:'換金の Batch。市分MPT '+fmt(c)+' を返す'}]:[]),
      ...(f?[{t:'Payment',from:vendors[v],to:ACC.issuer,by:'同じ Batch。基金分MPT '+fmt(f)+' を返す'}]:[]),
      ...(c?[{t:'Payment',from:ACC.city,to:vendors[v],by:'市分 × 倍率 '+fmt(cityPaidOf(rows))+' RLUSD（Memo に被害スコア・倍率・履歴の版）'}]:[]),
      ...(f?[{t:'Payment',from:ACC.fund,to:vendors[v],by:'基金分 × 倍率 '+fmt(fundPaidOf(rows))+' RLUSD（Memo に被害スコア・倍率・履歴の版）'}]:[])]};
    const requests=vendors.map((name,v)=>{
      const rows=pending.filter(x=>x.vendor===v);
      if(!rows.length)return '';
      return section(name+'からの換金の申請（'+rows.length+'件）',
        table(cols,[...lines(rows),total(rows)],[2,3,4,5])+checkLine(rows)+
        window.demoLedger('換金の Batch（'+name+'と市が署名）',[{txs:batchLg(v,rows)}])+
        '<p class="cash-action"><button type="button" class="pill" data-cash="'+v+'">換金する：MPT '+fmt(round2(sum(rows.map(x=>x.city+x.fund))))+' → '+fmt(paidOf(rows))+' RLUSD</button></p>');
    }).join('');
    // 換金の履歴：事業者 × 換金日（換金の Batch 1件）
    const groups=[...new Set(done.map(x=>x.vendor+'/'+exchangeDate(x)))].map(k=>{const [v,d]=k.split('/').map(Number);return {v,d,rows:done.filter(x=>x.vendor===v&&exchangeDate(x)===d)}})
      .sort((a,b)=>b.d-a.d||a.v-b.v);
    const history=groups.length?table(['事業者','換金日','市分（MPT）','基金分（MPT）','支払額（RLUSD）'],
      groups.map(g=>[link('payments/'+g.v,vendors[g.v]),'12月'+g.d+'日',fmt(round2(sum(g.rows.map(x=>x.city)))),fmt(round2(sum(g.rows.map(x=>x.fund)))),fmt(paidOf(g.rows))]),[2,3,4],'',groups.map(g=>batchLg(g.v,g.rows))):note('換金の記録なし');
    return header(views.cash,'事業者が受け取ったMPTを市に戻し、納品先の避難所の倍率を掛けたRLUSDを受け取る')+balances+
      (requests||section('換金の申請',note('12月'+scenes[stage].date+'日に届いた換金の申請はありません')))+
      note('支払額 ＝ MPT × 納品先の避難所の倍率。市分は自主財源用から、基金分は基金の受け取り用から払う。品目の一覧にない品目（お酒・たばこなど）と、おむつ以外に使われた基金分は換金しない。')+
      section('換金の履歴',history);
  }
  const pages={overview,people:residents,purchases,payments,cash:cashView,expiry,partners:partnersView};
  const menuLabels={overview:views.overview,cash:views.cash,expiry:views.expiry,partners:views.partners};
  const parentPage={people:'expiry',payments:'cash',purchases:'overview'};
  menu.innerHTML=Object.entries(menuLabels).map(([key,label])=>'<li><button type="button" data-page="'+key+'">'+label+'</button></li>').join('');
  // 流れの図の斜線：SVG は横が％の座標で引き伸ばされるので、模様を幅の逆数で縮めて、どの幅でも 45 度・6px 間隔に見せる
  function fitFlow(body){
    const svg=body.querySelector('.flow-ribbons'), w=svg&&svg.clientWidth;
    if(!w)return;
    svg.querySelectorAll('pattern').forEach(p=>p.setAttribute('patternTransform','scale('+(100/w)+' 1) rotate(45)'));
  }
  const flowObserver=new ResizeObserver(entries=>entries.forEach(e=>fitFlow(e.target)));
  function render(focus=false){
    let [route,raw]=location.hash.slice(1).split('/');
    if(route==='people' && raw===undefined){
      route='expiry';
      history.replaceState(history.state,'','#expiry');
    }
    if(route==='purchases' && raw===undefined){
      route='overview';
      history.replaceState(history.state,'','#overview');
    }
    const legacyFunds=route==='funds' && raw===undefined;
    if(legacyFunds)history.replaceState(history.state,'','#overview');
    const page=Object.hasOwn(views,route)?route:'overview';
    const max=page==='people'?people.length:page==='payments'?vendors.length:page==='purchases'?shelters().length:0;
    const id=/^\d+$/.test(raw)&&Number(raw)<max?Number(raw):undefined;
    dateInput.value=selectedDate;
    const current=today();
    document.querySelector('#date-status').textContent=selectedDate===current?'本日':selectedDate<current?'過去':'予定日';
    document.querySelector('#today').hidden=selectedDate===current;
    content.innerHTML=raw!==undefined && id===undefined
      ? header('指定された記録を開けません')+link(page,views[page]+'へ戻る')
      : stage<0 ? header(views[page])+note('この日付の記録はありません。')
      : pages[page](id);
    flowObserver.disconnect();
    content.querySelectorAll('.flow-body').forEach(b=>{flowObserver.observe(b);fitFlow(b)});
    const toggle=document.querySelector('#menu-toggle');
    const activePage=parentPage[page]||page;
    toggle.textContent='メニュー・'+menuLabels[activePage];
    toggle.setAttribute('aria-expanded','false');
    document.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-current',b.dataset.page===activePage?'page':'false'));
    // 場面のボタンは避難所と同じ形：済んだ場面はチェック、いまの場面（＝本日）は aria-current。表示日で過去を見ても場面は動かさない
    const now=sceneDates.indexOf(demoToday);
    document.querySelectorAll('[data-stage]').forEach(b=>{
      const n=+b.dataset.stage, done=n<now;
      b.parentElement.className=done?'done':'';
      b.querySelector('.no').innerHTML=done?'<span class="ms" aria-hidden="true">check</span>':String(n+1);
      if(n===now)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');
    });
    drawMap();
    if(focus)content.querySelector('h1').focus();
    if(legacyFunds)content.querySelector('.payment-flow')?.closest('section').scrollIntoView();
  }
  document.querySelector('#menu-toggle').onclick=e=>{
    const toggle=e.currentTarget;
    toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
  };
  menu.onclick=e=>{const b=e.target.closest('[data-page]');if(b)location.hash=b.dataset.page};
  document.querySelector('.demo-scenes').onclick=e=>{
    const b=e.target.closest('[data-stage]');if(!b)return;
    demoToday=sceneDates[Number(b.dataset.stage)];
    selectDate(demoToday);
  };
  dateInput.onchange=()=>selectDate(dateInput.value);
  document.querySelector('#today').onclick=()=>{selectDate(today());dateInput.focus()};
  window.addEventListener('hashchange',()=>render(true));
  content.onclick=e=>{
    const button=e.target.closest('button');
    if(button?.dataset.period){
      paymentPeriod=button.dataset.period;
      render();
      content.querySelector('[data-period="'+paymentPeriod+'"]').focus({preventScroll:true});
      return;
    }
    if(button?.dataset.cash!==undefined){
      const v=Number(button.dataset.cash);
      pendingCash().filter(x=>x.vendor===v).forEach(x=>cashApproved.add(x.id));
      render();
      (content.querySelector('[data-cash]')||content.querySelector('h1')).focus();
      return;
    }
    if(button?.dataset.openRegister){
      content.querySelector('dialog[data-role="'+button.dataset.openRegister+'"]').showModal();
      return;
    }
    if(button?.hasAttribute('data-dismiss')){button.closest('dialog').close();return}
    if(button?.hasAttribute('data-delegate')){
      const index=Number(button.dataset.delegate);
      const facility=partners[index];
      if(facility?.role!=='避難所')return;
      facility.delegated=!facility.delegated;
      render();
      content.querySelector('[data-delegate="'+index+'"]').focus();
      return;
    }
  };
  content.onsubmit=e=>{
    e.preventDefault();
    const form=e.target, data=new FormData(form);
    if(form.hasAttribute('data-grant')){
      const i=Number(data.get('person')), date=Number(data.get('date')), p=people[i], err=form.querySelector('.grant-form-error');
      const account=grantAccounts()[p.shelter];
      const fail=!date?'この人に出せる日がありません':account.balance<DAILY?escape(account.name)+'の給付用の残高が足りません。補充してください':'';
      if(fail){err.textContent=fail;err.hidden=false;return}
      issued.push({pid:p.id,s:p.shelter,date,created:scenes[stage].date});
      render();
      content.querySelector('[data-grant] button').focus();
      return;
    }
    if(form.dataset.register){
      const name=data.get('name').trim();
      if(!name||partners.some(p=>p.name===name)){form.elements.name.setCustomValidity(name?'この名前は登録済みです':'名前を入力してください');form.elements.name.reportValidity();return}
      partners.push({name,role:form.dataset.register,delegated:false});
      form.closest('dialog').close();
      render();
      content.querySelector('[data-open-register="'+form.dataset.register+'"]').focus();
    }
  };
  content.oninput=e=>{if(e.target.name==='name')e.target.setCustomValidity('')};
  content.onchange=e=>{
    const form=e.target.closest('[data-grant]');
    if(!form)return;
    form.querySelector('.grant-form-error').hidden=true;
    if(e.target.name==='person')form.elements.date.innerHTML=dateOptions(Number(e.target.value));
  };
  render();
})();
