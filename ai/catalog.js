const personalAiModels=Object.freeze({
 ooi:'多井隆晴',
 sasaki:'佐々木寿人',
 hori:'堀慎吾',
 shiratori:'白鳥翔',
 kurosawa:'黒沢咲',
 okada:'岡田紗佳',
 daigo:'醍醐大',
 nakada:'中田花奈',
 shibata:'HIRO柴田',
 nakabayashi:'仲林圭',
 sonoda:'園田賢',
 watanabe:'渡辺太',
 takeuchi:'竹内元太'
});

function aiStyleName({model,call=0,attack=0}={}){
 if(Object.hasOwn(personalAiModels,model))return personalAiModels[model];
 if(call===0&&attack===0)return '均衡型';
 return (['门清','均衡','副露'][call+1]??'均衡')+(['守备','均衡','进攻'][attack+1]??'均衡')+'型';
}

if(typeof module!=='undefined')module.exports={personalAiModels,aiStyleName};
