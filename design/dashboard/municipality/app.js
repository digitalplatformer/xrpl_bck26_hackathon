// 市内の避難所ごとの架空の給付・換金記録。
// 財源は市の自主財源（市分MPT）と子ども基金（基金分MPT）の2つ。県は扱わない（spec/layers/00・03・04）。
(() => {
  const shelters = () => partners.filter(p=>p.role==='避難所');
  const vendors = ['事業者X','事業者Y'];
  const initialPartners = [
    ...['A市立第一小学校','中央公民館','北部体育館'].map(name=>({name,role:'避難所',delegated:true})),
    ...vendors.map(name=>({name,role:'事業者'}))
  ];
  let partners=initialPartners.map(p=>({...p}));
  const roster = [
    ...window.shelterDemo.initialPeople().map(p=>({...p,shelter:0})),
    {id:'c1',name:'山本 直子',shelter:1,until:'12月9日',order:{food:2}},
    {id:'c2',name:'中村 修',shelter:1,until:'12月9日',order:{water:2}},
    {id:'n1',name:'小林 美和',shelter:2,until:'12月9日',order:{diaper:2}}
  ];
  const views = {overview:'支援状況トップ', roster:'在所者と希望用品', people:'避難者の給付', expiry:'給付と期限・回収', purchases:'注文と換金支払い', payments:'市から事業者への換金支払い', donors:'子ども基金の使い道', partners:'避難所・事業者の登録'};

  // 値は仮。品目の値段は避難所と共通（shelter-demo-data.js）
  const ITEMS = window.shelterDemo.items;
  const DAILY = 10;                          // 市分の1日の基本量（MPT）
  const FUND_RATE = 0.5, FUND_ITEMS = {diaper:true};
  // 避難所ごとの基金分の枠（MPT）。03「発行上限」：基金分の枠の合計 × 最大倍率 ≤ 寄付の合計（20 RLUSD）
  // → 4 × 避難所3 × 1.5 = 18 ≤ 20。4は、第一小学校の高橋さち（おむつ2・食料3）が1日目に本人の市分 10 MPT で払える最小の枠でもある
  const FUND_LIMIT = 4;
  // 換金倍率は避難所のある地区の被害区分で決まる（なし1.0・中1.2・大1.5）
  // 被害オラクルが地区ごとに書く被害スコア（0〜100。07）。値と地区の形はデモ用の架空のもの（下に敷く実在の地図の川に沿わせただけ）。
  // 座標は緯度・経度。1つの Price Oracle に載るのは10件までなので、地区は8つ。川に近いほどスコアが高い
  const AREAS = [
    {name:'北西地区',score:15,area:[[35.65348,139.53602],[35.6548,139.54684],[35.65568,139.55659],[35.64469,139.55442],[35.64689,139.54468],[35.64645,139.53602]]},
    {name:'北部地区',score:22,area:[[35.65568,139.55659],[35.65612,139.56633],[35.65542,139.57716],[35.64117,139.57824],[35.64381,139.56633],[35.64469,139.55442]]},
    // 中央地区だけ、12月5日に被害スコアが上がる（47 被害中 → 74 被害大）。倍率が交換の時点の被害で決まることを見せるため（2026-12-08 ユーザー指示）
    {name:'中央地区',score:47,history:[[5,74]],area:[[35.65542,139.57716],[35.65524,139.5869],[35.65454,139.59664],[35.63677,139.59448],[35.63809,139.58582],[35.64117,139.57824]]},
    {name:'東部地区',score:31,area:[[35.65454,139.59664],[35.65392,139.60638],[35.6526,139.61613],[35.63149,139.61613],[35.63545,139.60638],[35.63677,139.59448]]},
    {name:'西部地区',score:55,area:[[35.64645,139.53602],[35.64689,139.54468],[35.64469,139.55442],[35.6387,139.55226],[35.64073,139.5436],[35.64205,139.53602]]},
    {name:'川西地区',score:74,area:[[35.64469,139.55442],[35.64381,139.56633],[35.64117,139.57824],[35.62753,139.57066],[35.62973,139.5685],[35.63413,139.56416],[35.6387,139.55226]]},
    {name:'南部地区',score:86,area:[[35.64117,139.57824],[35.63809,139.58582],[35.63677,139.59448],[35.62075,139.59231],[35.62313,139.58149],[35.62753,139.57066]]},
    {name:'川東地区',score:63,area:[[35.63677,139.59448],[35.63545,139.60638],[35.63149,139.61613],[35.61477,139.61613],[35.61873,139.60314],[35.62075,139.59231]]}
  ];
  // 被害区分と倍率（03「倍率」・07）：なし（0〜39）＝1.0、中（40〜69）＝1.2、大（70以上）＝1.5
  const levelOf = score => score>=70?{level:'大',rate:1.5}:score>=40?{level:'中',rate:1.2}:{level:'なし',rate:1};
  // 避難所がある地区（避難所の役割の証明に書く）と、地図上の位置。第一小学校＝南部地区、中央公民館＝中央地区、北部体育館＝北部地区
  const SHELTER_AT = [{area:6},{area:2},{area:1}];
  // 地区の文字は地区の中ほど。避難所のある地区は文字を少し北へ寄せ、避難所の印をその下に置く（文字と印を重ねない）
  const centerOf=a=>[0,1].map(k=>a.reduce((t,p)=>t+p[k],0)/a.length);
  SHELTER_AT.forEach(x=>{const [lat,lng]=centerOf(AREAS[x.area].area);AREAS[x.area].label=[lat+.0022,lng];x.at=[lat-.0024,lng-.0065]});
  // 東部・川東地区の文字は、隣の避難所の名前（英語では長い）と重ならないよう東に寄せる
  [[3,[0,.007]],[7,[-.0015,.004]]].forEach(([i,[dy,dx]])=>{const [lat,lng]=centerOf(AREAS[i].area);AREAS[i].label=[lat+dy,lng+dx]});
  // 換金倍率は避難所ごと。その避難所がある地区の被害区分で決まる
  // 被害スコアは日によって変わる（被害オラクルの履歴。spec/layers/03・07）。history：[その日から, スコア]。date は12月の日
  const scoreAt=(a,date)=>(a.history||[]).reduce((v,[from,score])=>date>=from?score:v,a.score);
  const districts = SHELTER_AT.map(x=>({...AREAS[x.area],at:x.at}));
  // 避難所の、その日の被害区分と倍率
  const levelAt=(s,date)=>levelOf(scoreAt(AREAS[SHELTER_AT[s].area],date));
  // 交換の取引（避難所 → 事業者。Memo に避難所の ID）は、19:00 に注文した翌朝、物資が届いたときに台帳に入る。倍率はその時点の被害で決まる
  const exchangeDate=x=>x.day+3;
  const rateOf=x=>levelAt(x.shelter,exchangeDate(x)).rate;
  const cityBudget = 2000;                   // 市の自主財源（RLUSD）
  // 子ども基金の寄付（20 RLUSD）。寄付者と市が署名する寄付の Batch で、基金の受け取り用が RLUSD を受け取り、同時に基金分 MPT を受け取る。
  // 寄付者には返さない。換金されなかった分の RLUSD は基金の受け取り用に残る（spec/layers/03・2026-12-08）
  const donationTotal = 20;
  const deadlines = {discount:'12月6日 19:00', fundCash:'12月7日 終了時', cityCash:'12月8日 終了時'};

  const scenes = [
    {date:3, day:1},
    {date:4, day:2},
    {date:5, day:3},
    {date:9, day:7}
  ];
  const round2 = n => Math.round(n*100)/100;
  const lastStayDate = r => Number(r.until.match(/12月(\d+)日/)[1]);
  const daysOf = r => Math.min(3,lastStayDate(r)-2);
  // 市の合成記録。3日・4日の申告をもとに19時に発注。5日は申告のみ、9日は申告記録なし。
  const dailyRequests = {
    3:Object.fromEntries(roster.filter(r=>r.order).map(r=>[r.id,r.order])),
    4:{p1:{water:2,food:2},p3:{diaper:2,food:3},c1:{food:2},c2:{water:2},n1:{diaper:2}},
    5:{p1:{water:2},p3:{diaper:1},c1:{food:2},n1:{water:1}}
  };
  function rosterAt(date){
    return people.map((person,id)=>({person,id,order:dailyRequests[date]?.[person.id]}))
      .filter(({person})=>date<=lastStayDate(person));
  }

  // 1日目・2日目の19:00の発注を再現する（04の規則：基金は受付順に枠まで、本人の市分で払えない人は含めない、2者で等分し端数は交互）
  const ledger = (() => {
    const rows=[]; let turn=0;
    const fundLeft=districts.map(()=>FUND_LIMIT);
    [1,2].forEach(day=>{
      districts.forEach((_,s)=>{
        const items={}, shares=[];
        roster.filter(r=>r.shelter===s && dailyRequests[day+2][r.id] && day<=daysOf(r)).forEach(r=>{
          const order=dailyRequests[day+2][r.id];
          let fund=0, cost=0; const fundItems={};
          for(const [k,q] of Object.entries(order)){
            const c=q*ITEMS[k][1]; cost+=c;
            if(FUND_ITEMS[k]){const f=Math.min(c*FUND_RATE,fundLeft[s]-fund);fundItems[k]=f;fund+=f}
          }
          if(cost-fund>DAILY)return;            // 本人の市分で払えない人の申告は含めない
          fundLeft[s]-=fund;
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
            const people={};
            mine.forEach(u=>{people[u.id]=round2((people[u.id]||0)+ITEMS[k][1]-u.fund)});
            const fund=round2(mine.reduce((t,u)=>t+u.fund,0));
            rows.push({id:'12'+String(day+2).padStart(2,'0')+'-'+(s+1)+'XY'[v],day,shelter:s,vendor:v,item:k,qty,
              fund,city:round2(qty*ITEMS[k][1]-fund),people,served:mine.filter(u=>u.fund>0).map(u=>day+'-'+u.id)});
          });
        }
      });
    });
    return rows;
  })();

  const people=roster.map(r=>({...r,
    daily:Array.from({length:daysOf(r)},(_,i)=>round2(ledger.filter(x=>x.day===i+1).reduce((a,x)=>a+(x.people[r.id]||0),0))),
    }));

  // 「本日」は実際の今日ではなく、デモの場面の日付（避難所・避難者アプリと同じく、デモの時間で動かす。2026-12-07 ユーザー指示）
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
  const fmt = n => n.toLocaleString('ja-JP',{maximumFractionDigits:2});
  const sum = values => values.reduce((a,b)=>a+b,0);
  const note = text => '<p class="note">'+text+'</p>';
  const section = (title,body) => '<section class="section"><div class="section-head"><h2>'+title+'</h2></div><div class="section-body">'+body+'</div></section>';
  const link = (route,label) => '<a href="#'+route+'">'+label+'</a>';
  // hidden：見出しを画面には出さず、読み上げとフォーカスの行き先には残す
  const header = (title,sub='',hidden=false) => '<header class="page-head'+(hidden?' visually-hidden':'')+'"><div><h1 tabindex="-1">'+title+'</h1>'+(sub?'<p>'+sub+'</p>':'')+'</div></header>';
  const facts = items => '<dl class="summary facts">'+items.map(([label,n,unit,detail=''])=>'<div class="card stat"><dt>'+label+'</dt><dd>'+(detail?'<span class="grant-total">':'')+fmt(n)+'<small>'+unit+'</small>'+(detail?'</span>':'')+detail+'</dd></div>').join('')+'</dl>';
  const rateLabel = x => rateOf(x).toFixed(1)+'倍';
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
  // 市分の給付エスクローを1日ずつ数える。
  function grants(p) {
    return p.daily.map((spent,i)=>{
      const day = i + 1;
      const closed = day < scenes[stage].day;
      const used = closed ? spent : 0;
      return {label:day+'日目',day,amount:DAILY,used,
        state:closed ? used?'完了':'失効' : day > scenes[stage].day?'開始前':'利用可能'};
    });
  }
  function totals(rows) {
    const amount=sum(rows.map(x=>x.amount)), used=sum(rows.map(x=>x.used));
    const expired=sum(rows.filter(x=>x.state==='失効').map(x=>x.amount));
    const pending=sum(rows.filter(x=>x.state==='開始前'||x.state==='利用可能').map(x=>x.amount));
    // 受け取った後に使われなかった残高（手元の残高）は回収しない。被災者に返還を求めないため（spec/layers/03・2026-12-08）
    return {amount,used,expired,pending,held:round2(amount-used-expired-pending)};
  }
  // 19:00に発注した分は翌日に届き、受け取った日に事業者が換金する。表示日より前の発注分はすべて換金済み
  const ordered = () => ledger.filter(x=>x.day<scenes[stage].day);
  const cashed = ordered;
  const paidDate = day => '12月'+(day+3)+'日';
  const inPeriod = rows => paymentPeriod==='daily'?rows.filter(row=>exchangeDate(row)===scenes[stage].date):rows;
  const paidOf = rows => round2(sum(rows.map(x=>(x.city+x.fund)*rateOf(x))));
  const fundPaidOf = rows => round2(sum(rows.map(x=>x.fund*rateOf(x))));
  const cityPaidOf = rows => round2(sum(rows.map(x=>x.city*rateOf(x))));
  function payout(rows) {
    return {city:round2(sum(rows.map(x=>x.city))),fund:round2(sum(rows.map(x=>x.fund))),
      cityPaid:cityPaidOf(rows),fundPaid:fundPaidOf(rows),paid:paidOf(rows)};
  }
  // ---------- 台帳の記録（「台帳の記録を表示する」のときだけ出す。shared/ledger.js） ----------
  // from → to はお金・証明が動く向き、by は実際に送る人
  const ACC={issuer:'市の発行用',city:'市の自主財源用',fund:'基金の受け取り用',keeper:'キーパー',donor:'寄付者の寄付用'};
  // 子ども基金：事業者に払った額と、基金の受け取り用に残った額。締め切りの後も残りは寄付者に返さず、基金の受け取り用に残る
  function donation() {
    const paid=fundPaidOf(cashed());
    return {paid,remaining:round2(donationTotal-paid),after:stage===3};
  }
  // 避難所ごとの基金分の枠：配分（固定。配分の規則は Q22 で相談中）・使った額・残り。基金分の換金の締め切りの後は、残りを Clawback で回収する
  const fundShelters=()=>initialPartners.filter(p=>p.role==='避難所').map((f,i)=>{const used=round2(sum(ordered().filter(x=>x.shelter===i).map(x=>x.fund)));
    return {name:f.name,allotted:FUND_LIMIT,used,left:round2(FUND_LIMIT-used)}});
  function usableAmount(rows) {
    if(stage===3)return 0;
    return sum(rows.filter(g=>g.state==='利用可能').map(g=>g.amount))+totals(rows).held;
  }
  function overview(){
    const periodButton=(period,label)=>'<button type="button" data-period="'+period+'" aria-pressed="'+(paymentPeriod===period)+'">'+label+'</button>';
    const periods='<div class="payment-periods" role="group" aria-label="支払いの集計期間">'+
      periodButton('cumulative','累計')+periodButton('daily','表示日分')+'</div>';
    const expiryLink=stage===3?link('expiry','未受取の給付と基金の回収額を見る'):'';
    const cumulative=cashed();
    const rows=inPeriod(cumulative);
    return header(views.overview,'',true)+section('財源から事業者への支払い',periods+paymentFlow(cumulative,rows)+expiryLink)+rateMap();
  }
  function rosterView(id) {
    const items=Object.entries(ITEMS);
    const columns=['避難所','在所者数（人）',...items.map(([,item])=>escape(item[0]))];
    const date=scenes[stage].date;
    const current=rosterAt(date);
    const groups=shelters().map((facility,index)=>{
      const entries=current.filter(({person})=>person.shelter===index);
      const name=escape(facility.name);
      const expanded=index===id;
      const groupId='shelter-residents-'+index;
      const control=entries.length?'<button type="button" class="roster-toggle" aria-expanded="'+expanded+'" aria-controls="'+groupId+'">'+name+'</button>':name;
      const totals=items.map(([key])=>'<td class="n">'+(dailyRequests[date]?sum(entries.map(({order})=>order?.[key]||0)):'—')+'</td>').join('');
      const head='<tbody><tr><th scope="row">'+control+'</th><td class="n">'+entries.length+'</td>'+totals+'</tr></tbody>';
      const names=entries.map(({person,id,order})=>'<tr><td>'+link('people/'+id,escape(person.name)+'さん')+'</td><td></td>'+
        items.map(([key])=>'<td class="n">'+(order?.[key]||'—')+'</td>').join('')+'</tr>').join('');
      return head+'<tbody id="'+groupId+'" class="roster-members"'+(expanded?'':' hidden')+'>'+names+'</tbody>';
    });
    return header(views.roster,'12月'+date+(dailyRequests[date]?'日の在所者と希望数':'日の在所者（希望数の記録なし）'))+
      '<div class="table-wrap"><table class="roster-columns" aria-label="避難所別の在所者と希望数"><thead><tr>'+
        columns.map((label,i)=>'<th scope="col"'+(i?' class="n"':'')+'>'+label+'</th>').join('')+
        '</tr></thead>'+groups.join('')+'</table></div>';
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
    return link('roster/'+p.shelter,'在所者と希望用品に戻る')+header(p.name+'さんの給付','受付場所　'+shelters()[p.shelter].name+' ／ 在所の期限　'+p.until)+
      facts([['今、注文に使える給付額',usableAmount(g),'MPT']])+
      section('給付ごとの記録',table(['対象','給付額（MPT）','状態','使用額（MPT）'],g.map(x=>[x.label,x.amount,x.state,fmt(x.used)]),[1,3],'grant-columns'))+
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
  const LV={なし:'none',中:'mid',大:'big'};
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
      return '<span class="area-label" style="'+pos(c)+'"><span>'+a.name+'</span><b>'+damageLabel(score)+'<span class="num">'+lv.rate.toFixed(1)+'倍</span></b></span>';
    }).join('');
    const pins=districts.map((d,s)=>{const f=shelters()[s];return f?'<a class="map-pin" href="#roster/'+s+'" style="'+pos(d.at)+'">'+escape(f.name)+'</a>':''}).join('');
    return section('地区の被害と換金倍率 <time class="map-as-of" datetime="'+selectedDate+'">12月'+date+'日時点</time>','<figure class="rate-map"><div class="map-canvas"><canvas class="map-tiles" width="'+MAP_W+'" height="'+MAP_H+'" aria-hidden="true"></canvas>'+svg+labels+pins+'</div>'+
      // 出典は地図の外（地図の中に文字を増やさない）。Esri の利用条件で表示が必要
      '<figcaption class="map-credit" translate="no">Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors</figcaption></figure>');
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
      return [escape(f.name),paidDate(day),rateLabel(r[0]),fmt(round2(sum(r.map(x=>x.city)))),fmt(round2(sum(r.map(x=>x.fund)))),fmt(paidOf(r))];
    }));
    return link('overview','支援状況トップに戻る')+header(vendors[id]+'への支払い')+
      table(['財源','換金したMPT',paymentPeriod==='daily'?'支払額（表示日分・RLUSD）':'支払額（累計・RLUSD）'],[['市の自主財源',fmt(o.city),fmt(o.cityPaid)],['子ども基金',fmt(o.fund),fmt(o.fundPaid)]],[1,2],'',[
        o.city?[{t:'Payment',from:vendors[id],to:ACC.issuer,by:'換金の Batch（'+datesFor('city')+'）で返却'},{t:'Payment',from:ACC.city,to:vendors[id],by:'市分 × 倍率'}]:[],
        o.fund?[{t:'Payment',from:vendors[id],to:ACC.issuer,by:'換金の Batch（'+datesFor('fund')+'）で返却'},
         {t:'Payment',from:ACC.fund,to:vendors[id],by:'基金分 × 倍率'}]:[]])+
      section('納品先の避難所と倍率',table(['納品先の避難所','換金日','換金倍率','市の基本分（MPT）','基金分（MPT）','支払額（RLUSD）'],byShelter,[2,3,4,5],'day-columns'))+
      section('市の基本分の内訳',table(['納品先の避難所','避難者','市の基本分（MPT）'],people.flatMap((p,i)=>{const city=round2(sum(rows.map(row=>row.people[p.id]||0)));return city?[[shelters()[p.shelter].name,link('people/'+i,p.name+'さん'),fmt(city)]]:[]}),[2],'delivery-columns'));
  }
  // 子ども基金の使い道（spec/layers/08 の場面9）：寄付が基金分 MPT になったこと・どの避難所にいくら配ったか・どこに使われたか・基金の受け取り用に残った額
  // Left: the whole amount. Right: its two destinations, in the same unit.
  function splitFigure(label,total,unit,branches,extraClass=''){
    const value=n=>'<strong class="num">'+fmt(n)+' <small>'+unit+'</small></strong>';
    return '<figure class="card split-figure '+extraClass+'"><figcaption><span>'+label+'</span>'+value(total)+'</figcaption>'+
      '<ul>'+branches.map(([name,n])=>'<li><span>'+name+'</span>'+value(n)+'</li>').join('')+'</ul></figure>';
  }
  function donors() {
    const d=donation(), fs=fundShelters();
    const uses=ordered().filter(x=>x.fund>0);
    const issued=FUND_LIMIT*fs.length;
    const useLg=uses.map(x=>[{t:'Payment',from:escape(shelters()[x.shelter].name),to:vendors[x.vendor],by:'受け取りの交換の Batch'},
      {t:'Payment',from:vendors[x.vendor],to:ACC.issuer,by:'換金の Batch（'+paidDate(x.day)+'）で返却'},
      {t:'Payment',from:ACC.fund,to:vendors[x.vendor],by:'基金分 × 倍率'}]);
    const totalsRow=['市内合計',fmt(issued),fmt(sum(fs.map(f=>f.used))),fmt(sum(fs.map(f=>f.left)))];
    return header(views.donors,'子ども基金の寄付で、おむつ代の半分を補助')+
      splitFigure('子ども基金からの寄付',donationTotal,'RLUSD',[['事業者に支払った額',d.paid],['寄付の残額',d.remaining]])+
      section('A市が避難所に配ったおむつ割引枠',splitFigure('避難所に配った額',issued,'MPT',[['割引に使った額',sum(fs.map(f=>f.used))],[d.after?'未使用で回収した額':'避難所に残っている額',sum(fs.map(f=>f.left))]])+
        '<details class="allocation-detail"><summary>避難所別の内訳</summary>'+table(['避難所','配った枠（MPT）','割引に使った分（MPT）',d.after?'回収した分（MPT）':'残りの枠（MPT）'],
        [...fs.map(f=>[escape(f.name),fmt(f.allotted),fmt(f.used),fmt(f.left)]),totalsRow],[1,2,3],'shelter-balances',
        [...fs.map(f=>[{t:'Payment',from:ACC.fund,to:escape(f.name),by:'おむつ割引枠の配分'},...(d.after&&f.left?[{t:'Clawback',from:escape(f.name),to:ACC.issuer,by:'残った枠を回収'}]:[])]),
          [{t:'Payment',from:ACC.donor,to:ACC.fund,by:'寄付の Batch（寄付者と市が署名）'},
           {t:'Payment',from:ACC.issuer,to:ACC.fund,by:'同じ寄付の Batch で発行'}]],[0])+'</details>')+
      section('おむつ割引を使った購入',uses.length?table(['購入ID','避難所','事業者','品目','割引に使った分（MPT）','換金倍率','寄付からの支払額（RLUSD）'],
        uses.map(x=>[x.id,escape(shelters()[x.shelter].name),vendors[x.vendor],ITEMS[x.item][0]+' × '+x.qty,fmt(x.fund),rateLabel(x),fmt(round2(x.fund*rateOf(x)))]),[4,5,6],'purchase-columns',useLg,[1]):note('基金を使った購入なし'));
  }
  // 被害に応じた支払い（2026-12-08 ユーザーと決定）：出どころ → A市（避難所ごとの内訳 × 倍率）→ 事業者 の1枚の図。
  // 実際の送金は A市の口座から事業者へ。避難所はお金を通さないので、帯は避難所に入れず、A市の箱に出し入れする（2026-12-08 ユーザー指摘「避難所から RLUSD が流れるっぽい」）。
  // 避難所は A市の箱の中の内訳（「○○の分」。根拠は換金の取引の Memo の避難所の ID）。帯の出入りの位置を内訳の行の高さにそろえ、どの避難所の分かを追えるようにする。
  // 帯の太さはどこでも実際に払った RLUSD（単位を途中で変えると太さを比べられないため）。帯の色は出どころ（子ども基金／市の自主財源）。
  // 内訳の行は被害区分ごと（なし・中・大の最大3行）。日付ごとにすると、避難の日数だけ行が増えるため（同日 ユーザー指摘）。日ごとの内訳は「注文と換金支払い」の表で見る。
  // 「上乗せ」は仕様書ではやめた居住による上乗せ給付の言葉なので使わない（2026-12-08 ユーザー指摘）
  function paymentFlow(cumulative,rows) {
    const fundPaid=fundPaidOf(rows), cityPaid=cityPaidOf(rows);
    const figure='<figure class="payment-flow card">';
    const sources=[
      {src:'fund',name:'子ども基金',budget:donationTotal,spent:fundPaidOf(cumulative),paid:fundPaid},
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
    // 期間中に区分が変わった避難所は「被害中→大」と書き、倍率は1つに決まらないので出さない。日数は出さない（日が経っても行が増えない）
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
      const levels=['なし','中','大'].filter(level=>groups.has(level)).map(level=>{
        const {rate,days}=groups.get(level);
        return '<span class="flow-level"><i class="d-'+LV[level]+'"></i><span>被害'+level+'</span><b>'+rate.toFixed(1)+'倍</b><span>'+days.size+'日</span></span>';
      }).join('');
      return '<li>'+link('roster/'+n.s,escape(n.name))+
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
    const all=people.flatMap(grants);
    const {day}=scenes[stage];
    const closed=all.filter(g=>g.day<day);
    const returned=totals(closed).expired;
    const base=sum(closed.map(g=>g.amount));
    const end=closed.length?Math.max(...closed.map(g=>g.day))+2:null;
    const period=end===null?'精算済みの日の給付はまだありません':end===3?'12月3日に市が用意した基本分':'12月3日〜'+end+'日に市が用意した基本分';
    const credited=closed.filter(g=>g.state==='完了');
    const summary=splitFigure(period,base,'MPT',[
      ['注文に含まれた人への給付（延べ'+credited.length+'人分）',base-returned],['注文に含まれず避難所に戻った額',returned]
    ],'return-result');
    const days=[...new Set(all.filter(g=>g.day<=day).map(g=>g.day))].sort((a,b)=>a-b);
    const history=days.map(n=>{
      const grantsForDay=all.filter(g=>g.day===n);
      const settled=n<day;
      const total=sum(grantsForDay.map(g=>g.amount));
      const back=totals(grantsForDay).expired;
      return ['12月'+(n+2)+'日分',fmt(total),settled?fmt(total-back):'受付中',settled?fmt(sum(grantsForDay.map(g=>g.used))):'未確定',settled?fmt(back):'未確定'];
    });
    const returnLedger=days.map(n=>closed.some(g=>g.day===n && g.state==='失効')?
      [{t:'EscrowCancel',from:'未受取の基本分',to:'各避難所の給付用',by:'猶予期間後の返還'}]:[]);
    const balances=fundShelters();
    const after=stage===3;
    const left=sum(balances.map(f=>f.left));
    return header(views.expiry)+summary+
      section('日別の基本分（市内合計・MPT）',table(['給付の対象日','市が用意した額','注文に含まれた人への給付','うち物資代に使った額','避難所に戻った額'],history,[1,2,3,4],'',returnLedger)+
        note('19時の発注に含まれなかった基本分は、その日の終了後、猶予期間を過ぎると避難所の給付用口座に戻ります。')+
        note('受取済みの基本分のうち、使わなかった額は本人のウォレットに残ります。'))+
      section('割引と換金の締め切り',table(['締め切り','対象'],[
        [deadlines.discount,'避難所がおむつを割引価格で注文'],
        [deadlines.fundCash,'事業者が子ども基金分を換金'],
        [deadlines.cityCash,'事業者が市の基本分を換金']
      ],[])+note('<span>'+(after?'おむつ割引枠の回収済み額':'おむつ割引枠の回収予定額')+'</span>　'+fmt(left)+' MPT'));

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
  const pages={overview,roster:rosterView,people:residents,purchases,payments,expiry,donors,partners:partnersView};
  const menuLabels={overview:views.overview,roster:views.roster,expiry:views.expiry,donors:views.donors,partners:views.partners};
  const parentPage={people:'roster',payments:'overview',purchases:'overview'};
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
    const max=page==='people'?people.length:page==='payments'?vendors.length:(page==='roster'||page==='purchases')?shelters().length:0;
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
    if(page==='roster' && id!==undefined && stage>=0){
      content.querySelector('#shelter-residents-'+id)?.previousElementSibling?.scrollIntoView({block:'center'});
    }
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
    if(button?.classList.contains('roster-toggle')){
      const group=document.getElementById(button.getAttribute('aria-controls'));
      group.hidden=!group.hidden;
      button.setAttribute('aria-expanded',String(!group.hidden));
      return;
    }
    if(button?.dataset.period){
      paymentPeriod=button.dataset.period;
      render();
      content.querySelector('[data-period="'+paymentPeriod+'"]').focus({preventScroll:true});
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
  render();
})();
