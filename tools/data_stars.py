#!/usr/bin/env python3
"""恒星星表、星座连线、背景银河贴图。
用法: python tools/data_stars.py <下载缓存目录>
产物: data/stars.bin, data/stars_meta.json, textures/sky/milkyway.jpg
依赖: numpy pillow OpenEXR
"""
import csv, json, math, os, re, subprocess, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/universe-cache'
os.makedirs(CACHE, exist_ok=True)
SRC = {
    'hyg.csv': 'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv',
    'stellarium_modern.json': 'https://raw.githubusercontent.com/Stellarium/stellarium/master/skycultures/modern/index.json',
    'milkyway_gal.exr': 'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k_gal.exr',
    'milkyway_gal_8k.exr': 'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_8k_gal.exr',
    'exo_hosts.csv': 'https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=select+hostname,max(ra)+as+ra,max(dec)+as+dec,max(sy_dist)+as+dist,max(st_teff)+as+teff,max(st_rad)+as+rad,max(st_mass)+as+mass,max(sy_vmag)+as+vmag,max(sy_pnum)+as+np,max(st_spectype)+as+sp+from+pscomppars+group+by+hostname&format=csv',
}
def get(name):
    p = os.path.join(CACHE, name)
    if not os.path.exists(p):
        subprocess.check_call(['curl', '-sSfL', '-m', '300', '-o', p, SRC[name]])
    return p

G = np.array([[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
              [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
              [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]])
def eq2world(v):
    g = np.asarray(v, float) @ G.T
    return np.stack([g[..., 0], g[..., 2], -g[..., 1]], -1)
def radec(ra, dec, d):
    a, b = np.radians(ra), np.radians(dec)
    return eq2world([d*math.cos(b)*math.cos(a), d*math.cos(b)*math.sin(a), d*math.sin(b)])

# —— 中文名：传统星官名；没有通行星官名的用音译/编号 ——
CN = {'Sirius':'天狼星','Canopus':'老人星','Arcturus':'大角星','Rigil Kentaurus':'南门二 A','Toliman':'南门二 B','Proxima Centauri':'比邻星','Vega':'织女星','Capella':'五车二','Rigel':'参宿七','Procyon':'南河三','Achernar':'水委一','Betelgeuse':'参宿四','Hadar':'马腹一','Altair':'牛郎星','Acrux':'十字架二','Aldebaran':'毕宿五','Spica':'角宿一','Antares':'心宿二','Pollux':'北河三','Fomalhaut':'北落师门','Mimosa':'十字架三','Deneb':'天津四','Regulus':'轩辕十四','Adhara':'弧矢七','Castor':'北河二','Gacrux':'十字架一','Shaula':'尾宿八','Bellatrix':'参宿五','Elnath':'五车五','Miaplacidus':'南船五','Alnilam':'参宿二','Alnair':'鹤一','Alnitak':'参宿一','Alioth':'玉衡','Mirfak':'天船三','Kaus Australis':'箕宿三','Dubhe':'天枢','Wezen':'弧矢一','Alkaid':'摇光','Avior':'海石一','Sargas':'尾宿五','Menkalinan':'五车三','Atria':'三角形三','Alhena':'井宿三','Alsephina':'天社三','Peacock':'孔雀十一','Polaris':'北极星','Mirzam':'军市一','Alphard':'星宿一','Hamal':'娄宿三','Algieba':'轩辕十二','Diphda':'土司空','Nunki':'斗宿四','Menkent':'库楼三','Alpheratz':'壁宿二','Mirach':'奎宿九','Saiph':'参宿六','Kochab':'帝星','Tiaki':'鹤二','Rasalhague':'候','Algol':'大陵五','Almach':'天大将军一','Denebola':'五帝座一','Cih':'策','Naos':'弧矢增二十二','Aspidiske':'海石二','Alphecca':'贯索四','Suhail':'天记','Mizar':'开阳','Sadr':'天津一','Schedar':'王良四','Eltanin':'天棓四','Mintaka':'参宿三','Caph':'王良一','Dschubba':'房宿三','Larawag':'尾宿二','Merak':'天璇','Izar':'梗河一','Enif':'危宿三','Ankaa':'火鸟六','Phecda':'天玑','Sabik':'宋','Scheat':'室宿二','Aludra':'弧矢二','Alderamin':'天钩五','Markeb':'天社五','Aljanah':'天津九','Markab':'室宿一','Menkar':'天囷一','Zosma':'西上相','Acrab':'房宿四','Arneb':'厕一','Gienah':'轸宿一','Ascella':'斗宿六','Zubeneschamali':'氐宿四','Unukalhai':'蜀','Sheratan':'娄宿一','Phact':'丈人一','Kraz':'轸宿四','Ruchbah':'阁道三','Muphrid':'右摄提一','Lesath':'尾宿九','Kaus Media':'箕宿二','Tarazed':'河鼓三','Porrima':'东上相','Hatysa':'伐三','Zubenelgenubi':'氐宿一','Cebalrai':'宗正一','Cursa':'玉井三','Kornephoros':'河中','Rasalgethi':'帝座','Rastaban':'天棓三','Nihal':'厕二','Kaus Borealis':'斗宿二','Algenib':'壁宿一','Alcyone':'昴宿六','Vindemiatrix':'东次将','Deneb Algedi':'垒壁阵四','Fawaris':'天津二','Tejat':'井宿一','Acamar':'天园六','Albaldah':'建三','Gomeisa':'南河二','Cor Caroli':'常陈一','Alniyat':'心宿一','Paikauhale':'心宿三','Fang':'房宿一','Sadalsuud':'虚宿一','Matar':'离宫四','Algorab':'轸宿三','Sadalmelik':'危宿一','Zaurak':'天苑一','Tianguan':'天关','Ras Elased Australis':'轩辕九','Alnasl':'箕宿一','Okab':'天市左垣六','Pherkad':'太子','Almaaz':'柱一','Seginus':'招摇','Albireo':'辇道增七','Dabih':'牛宿一','Mebsuta':'井宿五','Tania Australis':'中台二','Talitha':'上台一','Haedus':'柱二','Tabit':'参旗六','Errai':'少卫增八','Alfirk':'上卫增一','Sulafat':'渐台三','Skat':'羽林军二十六','Edasich':'左枢','Propus':'钺','Megrez':'天权','Chertan':'西次相','Segin':'阁道二','Muscida':'内阶一','Heze':'角宿二','Meissa':'觜宿一','Homam':'雷电一','Mothallah':'娄宿增六','Adhafera':'轩辕十一','Tania Borealis':'中台一','Achird':'王良三','Nekkar':'七公增五','Wasat':'天樽二','Rana':'天苑三','Subra':'轩辕十五','Sheliak':'渐台二','Ain':'毕宿一','Tarf':'柳宿增十','Algedi':'牛宿二','Zavijava':'右执法','Atlas':'昴宿七','Rotanev':'瓠瓜四','Prima Hyadum':'毕宿四','Nusakan':'贯索三','Thuban':'右枢','Nashira':'垒壁阵三','Alshain':'河鼓一','Ran':'天苑四','Electra':'昴宿一','Grumium':'天棓一','Secunda Hyadum':'毕宿三','Sualocin':'瓠瓜一','Alrescha':'外屏七','Giausar':'上辅','Sadachbia':'坟墓二','Maia':'昴宿四','Rasalas':'轩辕十','Alcor':'辅','Merope':'昴宿五','Taygeta':'昴宿二','Keid':'九州殊口增七','Titawin':'天大将军六','Pleione':'昴宿增十二','Celaeno':'昴宿增十六','Asterope':'昴宿三','Alsafi':'天厨二','Helvetios':'飞马座51','Copernicus':'巨蟹座55','Mira':'蒭藁增二','Cygnus X-1':'天鹅座 X-1','82 G. Eri':'波江座82','Barnard\'s Star':'巴纳德星','Kapteyn\'s Star':'卡普坦星','Luyten\'s Star':'鲁坦星','Van Maanen\'s Star':'范马南星','Lalande 21185':'拉兰德21185','Lacaille 9352':'拉卡伊9352','Lacaille 8760':'拉卡伊8760','Wolf 359':'沃尔夫359','Wolf 1061':'沃尔夫1061','Ross 128':'罗斯128','Ross 154':'罗斯154','Ross 248':'罗斯248','Ross 614':'罗斯614','Groombridge 34':'格鲁姆布里奇34','Groombridge 1830':'格鲁姆布里奇1830','Struve 2398 A':'斯特鲁维2398 A','Kruger 60':'克鲁格60','EZ Aqr':'宝瓶座EZ','La Superba':'常陈四','Polaris Australis':'南极星','Xihe':'羲和','Guniibuu':'天江增三','Babcock\'s star':None}
CON = dict(zip('And Ant Aps Aqr Aql Ara Ari Aur Boo Cae Cam Cnc CVn CMa CMi Cap Car Cas Cen Cep Cet Cha Cir Col Com CrA CrB Crv Crt Cru Cyg Del Dor Dra Equ Eri For Gem Gru Her Hor Hya Hyi Ind Lac Leo LMi Lep Lib Lup Lyn Lyr Men Mic Mon Mus Nor Oct Oph Ori Pav Peg Per Phe Pic Psc PsA Pup Pyx Ret Sge Sgr Sco Scl Sct Ser Sex Tau Tel Tri TrA Tuc UMa UMi Vel Vir Vol Vul'.split(),
 '仙女座 唧筒座 天燕座 宝瓶座 天鹰座 天坛座 白羊座 御夫座 牧夫座 雕具座 鹿豹座 巨蟹座 猎犬座 大犬座 小犬座 摩羯座 船底座 仙后座 半人马座 仙王座 鲸鱼座 蝘蜓座 圆规座 天鸽座 后发座 南冕座 北冕座 乌鸦座 巨爵座 南十字座 天鹅座 海豚座 剑鱼座 天龙座 小马座 波江座 天炉座 双子座 天鹤座 武仙座 时钟座 长蛇座 水蛇座 印第安座 蝎虎座 狮子座 小狮座 天兔座 天秤座 豺狼座 天猫座 天琴座 山案座 显微镜座 麒麟座 苍蝇座 矩尺座 南极座 蛇夫座 猎户座 孔雀座 飞马座 英仙座 凤凰座 绘架座 双鱼座 南鱼座 船尾座 罗盘座 网罟座 天箭座 人马座 天蝎座 玉夫座 盾牌座 巨蛇座 六分仪座 金牛座 望远镜座 三角座 南三角座 杜鹃座 大熊座 小熊座 船帆座 室女座 飞鱼座 狐狸座'.split()))
assert len(CON) == 88
GREEK = dict(zip('Alp Bet Gam Del Eps Zet Eta The Iot Kap Lam Mu Nu Xi Omi Pi Rho Sig Tau Ups Phi Chi Psi Ome'.split(), 'αβγδεζηθικλμνξοπρστυφχψω'))

# 文献半径(太阳半径)、温度、介绍。半径/温度取常用文献值（见 SOURCES.milkyway.md）
LIT = {
 'La Superba':(315,2760,'一颗暗红色的碳星，天空中颜色最红的亮星之一。大气中的碳分子吸收掉蓝光，只让深红的光透出来。'),
 'Sirius':(1.71,9940,'全天最亮的恒星，距离仅 8.6 光年。它其实是双星：明亮的主星身旁有一颗地球大小、却重如太阳的白矮星伴星“天狼星 B”。'),
 'Canopus':(71,7400,'全天第二亮星，一颗正在演化的亮巨星，光度约为太阳的一万多倍。航天器常用它来定向。中国古人视其为寿星“南极老人”。'),
 'Arcturus':(25.4,4286,'北半球最亮的恒星，一颗橙色红巨星，年龄约 70 亿年。它以每秒约 120 公里掠过太阳系，是从银河厚盘闯入的过客。'),
 'Rigil Kentaurus':(1.2175,5790,'离太阳最近的恒星系统——半人马座 α 三合星的主星，几乎是太阳的孪生兄弟，与 B 星每 80 年互绕一周。'),
 'Toliman':(0.859,5260,'半人马座 α 三合星中稍小、稍冷的橙色成员，与 A 星最近时只相隔 11 个天文单位，约等于太阳到土星。'),
 'Proxima Centauri':(0.154,2990,'距离太阳最近的恒星，4.25 光年。这颗暗淡的红矮星肉眼不可见，却拥有一颗位于宜居带的类地行星比邻星 b。'),
 'Vega':(2.36,9600,'织女一，曾长期作为星等与色指数的零点。它自转极快，被甩成扁球，并且几乎以极点朝向我们。约 12000 年后它将成为北极星。'),
 'Capella':(11.98,4970,'看似一颗星，实为四合星：两颗黄巨星以 104 天周期紧密互绕，远处还有一对红矮星。'),
 'Rigel':(78.9,12100,'猎户的左脚，一颗蓝超巨星，光度约为太阳的十二万倍。它将在数百万年内以超新星结束生命。'),
 'Procyon':(2.05,6530,'小犬座最亮的星，距离 11.5 光年，刚刚离开主序。与天狼星一样，它也带着一颗白矮星伴星。'),
 'Achernar':(9.2,15000,'已知最扁的恒星之一：自转快到赤道半径比极半径大出三分之一以上，物质不断从赤道甩出形成盘。'),
 'Betelgeuse':(764,3600,'猎户的右肩，一颗红超巨星。若放在太阳的位置，它的表面将越过火星轨道直抵小行星带。2019–2020 年曾因喷出的尘埃而骤然变暗，未来十万年内会爆发为超新星。'),
 'Altair':(1.8,7550,'河鼓二，即“牛郎”。距离 16.7 光年，自转一圈只需约 9 小时，因此呈明显的扁球形。与织女星实际相距约 15 光年。'),
 'Aldebaran':(45.1,3900,'金牛的红色眼睛，一颗橙巨星。它看似位于毕星团之中，其实只有星团距离的不到一半。'),
 'Spica':(7.47,25300,'一对紧密的蓝色大质量恒星，4 天互绕一周，彼此的引力把对方拉成了蛋形。'),
 'Antares':(680,3660,'“大火”，天蝎的心脏。这颗红超巨星直径约为太阳的 680 倍；《诗经》“七月流火”说的正是它。'),
 'Pollux':(9.06,4865,'双子座最亮星，离我们最近的巨星之一，身边有一颗质量超过木星两倍的行星。'),
 'Fomalhaut':(1.84,8590,'一颗年轻的白色恒星，周围环绕着巨大的尘埃环，像放大版的柯伊伯带。韦布望远镜在其中看到了三层嵌套的盘。'),
 'Deneb':(203,8525,'夏季大三角中最遥远的一颗，距离一千余光年却仍是一等星——它的光度约为太阳的二十万倍，是肉眼可见最明亮的恒星之一。'),
 'Regulus':(3.6,11700,'狮子的心脏，四合星系统。主星自转接近解体极限。它几乎正好位于黄道上，常被月亮掩食。'),
 'Polaris':(46,6015,'现在的北极星，距天北极不到 1°，也是离我们最近的造父变星，每 4 天轻微脉动一次。'),
 'Algol':(2.73,12500,'著名的“魔星”：每 2.87 天，暗淡的伴星从亮星前方经过，亮度骤降到三分之一。古人早已注意到它的眨眼。'),
 'Mizar':(2.4,9000,'北斗的第六星。视力好的人能看到旁边的“辅”（开阳增一）。望远镜下开阳本身又是双星，是人类发现的第一对望远镜双星。'),
 'Alnilam':(32.4,27000,'猎户腰带正中的蓝超巨星，三颗腰带星中最远、最亮的一颗，光度达太阳的数十万倍。'),
 'Mira':(370,3000,'第一颗被发现的变星（1596 年）。这颗脉动红巨星在 332 天中亮度变化可达千倍以上，身后拖着长达 13 光年的彗尾状气流。'),
 "Barnard's Star":(0.187,3195,'自行最大的恒星，每年在天空移动 10.4 角秒，约 180 年走过一个满月的宽度。2025 年确认它有四颗行星，质量都只有地球的两到四成。'),
 'Wolf 359':(0.144,2800,'最近的恒星之一，距离 7.9 光年的红矮星，暗弱到若把它放在太阳的位置，从地球看去只有满月的约十倍亮。'),
 'Lalande 21185':(0.39,3550,'距离 8.3 光年的红矮星，北半球最亮的红矮星，已知至少有两颗行星。'),
 'Ran':(0.74,5080,'最近的年轻类太阳恒星，距离 10.5 光年，拥有尘埃盘与至少一颗巨行星，是早期太阳系的写照。'),
 "Kapteyn's Star":(0.29,3570,'一颗逆着银河系自转方向飞驰的银晕恒星，年龄约 110 亿年，可能来自一个早已被银河系吞并的矮星系。'),
 "Van Maanen's Star":(0.011,6130,'离太阳最近的单颗白矮星，体积与地球相仿、质量约为太阳的三分之二，是一颗死亡恒星的致密余烬。'),
 "Luyten's Star":(0.293,3380,'距离 12.4 光年的红矮星，拥有一颗位于宜居带的超级地球。'),
 'Ross 128':(0.197,3190,'距离 11 光年的宁静红矮星，它的行星罗斯 128 b 是最近的温和类地行星候选之一。'),
 'Cygnus X-1':(22.3,31000,'人类确认的第一个恒星级黑洞系统：约 21 倍太阳质量的黑洞正吞噬一颗蓝超巨星的物质，并发出强烈的 X 射线。'),
 'Almaaz':(143,7750,'神秘的食双星：每 27 年被一个巨大的不透明尘埃盘遮挡近两年。'),
 'Thuban':(3.4,10100,'约公元前 2700 年，建造金字塔的时代，它才是当时的北极星。'),
 'Alcyone':(9.3,12300,'昴星团最亮的成员，一颗蓝巨星，光度约为太阳的两千倍。'),
 'Albireo':(69,4270,'望远镜中最美的双星之一，金黄与宝蓝相映。'),
 'Sheliak':(15,13300,'两颗恒星近到正在交换物质，彼此被引力拉成泪滴状。'),
 'Kochab':(42,4030,'帝星，公元前一千多年前后曾充当北极星，与太子星一起绕着北极巡行。'),
 'Helvetios':(1.19,5761,'1995 年，人类在它身边发现了第一颗环绕类太阳恒星的系外行星——热木星飞马座 51 b，相关工作获 2019 年诺贝尔物理学奖。'),
 'Copernicus':(0.98,5198,'拥有至少五颗行星，其中巨蟹座 55 e 是一颗贴着恒星运行、表面熔融的岩浆世界。'),
 'Shaula':(8.8,25000,'天蝎尾针上的蓝色亮星，一个三合星系统，光度约为太阳的数万倍。'),
 'Acrux':(7.8,28000,'南十字最南端也是最亮的一颗，望远镜下分解为两颗炽热的蓝星。'),
 'Gacrux':(120,3690,'离太阳最近的 M 型红巨星，距离约 88 光年。'),
 'Hadar':(9,25000,'与南门二一起指向南十字，是一个由大质量蓝巨星组成的三合星。'),
 'Bellatrix':(5.8,22000,'猎户的左肩，约 250 光年外的蓝色巨星。'),
 'Mintaka':(16.5,29500,'猎户腰带最西边的一颗，几乎正位于天赤道上，是复杂的多合星。'),
 'Alnitak':(20,29500,'猎户腰带最东边的蓝超巨星，附近就是火焰星云和马头星云。'),
 'Saiph':(22.2,26500,'猎户的右脚，温度比参宿七更高，但大量能量以紫外线辐射。'),
 'Dubhe':(17,5010,'北斗七星斗口的第一星，与天璇连线延长约五倍便指向北极星。'),
 'Castor':(2.1,10300,'一个六合星系统：三对紧密双星在引力中共舞。'),
}
# 星表之外或距离需改用文献值的恒星: 名称 -> (中文, 副标题, ra, dec, dist_pc, Vmag, B-V, R, T, 光谱, 介绍, 别名)
EXTRA = [
 ('VY Canis Majoris','大犬座 VY','红特超巨星',110.7430,-25.7675,1170,7.95,2.24,1420,3490,'M3–M4.5','已知最大的恒星之一，半径约为太阳的 1400 倍，正以猛烈的喷发抛出自身物质。若置于太阳处，它将越过木星轨道。',['VY CMa'],35793),
 ('Mu Cephei','造父四','石榴石星',325.8769,58.7801,940,4.08,2.35,1259,3551,'M2 Ia','赫歇尔称它为“石榴石星”，是肉眼可见最红、也最巨大的恒星之一。',['石榴石星','仙王座μ'],107259),
 ('Delta Cephei','造父一','仙王座δ',337.2929,58.4152,273,3.95,0.60,43,5900,'F5Ib–G1Ib','造父变星的原型。1912 年勒维特发现这类恒星越亮、脉动越慢，由此有了丈量宇宙的“量天尺”。',['仙王座δ'],110991),
 ('Eta Carinae','海山二','船底座η',161.2648,-59.6845,2300,4.3,0.61,860,9400,'LBV','两颗合计超过一百倍太阳质量的恒星。1843 年它大爆发，一度成为全天第二亮星，并喷出“侏儒星云”。总光度约为太阳的五百万倍，大半被尘埃遮住、以红外线放出。',['Eta Car'],None),
 ('Luhman 16','卢曼16','褐矮星双星',162.3288,-53.3194,1.998,16.2,2.6,0.0087*10,1350,'L7.5+T0.5','2013 年才被发现的第三近邻恒星系统，由两颗褐矮星组成，大气中有铁滴与硅酸盐构成的云带。',['WISE 1049-5319'],None),
 ('UV Ceti','鲸鱼座 UV','鲁坦726-8',24.7566,-17.9500,2.68,12.6,1.85,0.14,2670,'M6 V','耀星的原型：平静的红矮星会在几十秒内突然增亮数倍乃至百倍。',['Luyten 726-8'],None),
 ("Teegarden's Star",'蒂加登星','白羊座',43.2540,16.8813,3.831,15.1,1.9,0.107,2904,'M7 V','距离 12.5 光年的超冷红矮星，拥有至少三颗行星，其中两颗位于宜居带。',['Teegarden'],None),
]
EXO = {  # hostname -> (中文, 副标题, 介绍)
 'TRAPPIST-1':('TRAPPIST-1','七颗地球大小的行星','只比木星略大的超冷红矮星，却拥有七颗地球大小的岩质行星，其中三四颗位于宜居带，是韦布望远镜的重点目标。'),
 'Kepler-452':('开普勒-452','“地球的表哥”','与太阳相似的 G 型恒星，开普勒-452b 在其宜居带内以 385 天公转。'),
 'Kepler-186':('开普勒-186','宜居带类地行星','2014 年在此发现第一颗位于另一恒星宜居带内、大小与地球相近的行星开普勒-186f。'),
 'Kepler-22':('开普勒-22','首颗开普勒宜居带行星','开普勒-22b 是开普勒望远镜确认的第一颗位于类太阳恒星宜居带内的行星。'),
 'KOI-351':('开普勒-90','八行星系统','拥有八颗已知行星，与太阳系并列行星数目最多的系统之一。'),
 'Kepler-11':('开普勒-11','紧凑的六行星系统','六颗行星几乎全部挤在比水星轨道还小的范围内。'),
 'Kepler-16':('开普勒-16','双日行星','《星球大战》塔图因的现实版：行星开普勒-16b 的天空中有两个太阳。'),
 'K2-18':('K2-18','宜居带亚海王星','韦布望远镜在其行星大气中探测到甲烷与二氧化碳，是否拥有海洋仍有激烈争论。'),
 'HD 209458':('HD 209458','首颗凌星行星','其行星“欧西里斯”是第一颗被观测到凌星、并被测出大气的系外行星，大气正在不断逃逸。'),
 'HD 189733':('HD 189733','深蓝的玻璃雨','其热木星呈深蓝色，风速可达每秒两千米，硅酸盐颗粒横向飞舞如玻璃雨。'),
 'TOI-700':('TOI-700','宜居带多行星','宁静的红矮星，拥有两颗位于宜居带、大小与地球相近的行星。'),
 'LHS 1140':('LHS 1140','可能的水世界','LHS 1140 b 密度偏低，可能是一颗覆盖冰层或海洋的水世界。'),
 'GJ 1214':('GJ 1214','蒸汽迷雾行星','其行星 GJ 1214 b 被厚厚的雾霾笼罩，是亚海王星的代表。'),
 'WASP-76':('WASP-76','铁雨行星','超热木星 WASP-76 b 白昼面热到能让铁蒸发，并可能在晨昏线凝结成铁雨。'),
 'HR 8799':('HR 8799','直接成像的四行星','人类首次直接拍到的多行星系统：四颗巨行星环绕一颗年轻恒星缓缓运行。'),
 'bet Pic':('绘架座β','年轻行星系统','仅约两千万岁，周围有侧对我们的巨大尘埃盘和三颗巨行星，正在上演行星系统的形成。'),
 'GJ 667 C':('GJ 667 C','三合星中的行星','三合星系统中的红矮星，宜居带内有超级地球。'),
 'PSR B1257+12':('脉冲星 B1257+12','最早发现的系外行星','1992 年在这颗毫秒脉冲星周围确认了人类发现的第一批系外行星——它们诞生于超新星的废墟中。'),
}

NODIST = {22783: 1600, 89341: 1100, 54463: 1700, 5165: 61, 33165: 800, 92202: 400, 31216: 400}   # pc，近似
# HYG 光谱型取到伴星/错值的，按文献改正
SPFIX = {'Capella': 'G8 III+G0 III', 'Dubhe': 'K0 III', 'Mebsuta': 'G8 Ib', 'Almach': 'K3 IIb', 'Izar': 'K0 II–III', 'Dabih': 'K0 II–III', 'Sheliak': 'B7 II', 'Meissa': 'O8 III', 'La Superba': 'C-N5 (碳星)', 'Rasalgethi': 'M5 II'}
# 直接采用文献温度/半径的特殊星（公式不适用）
FIXTR = {'La Superba': (2760, 315), 'Rasalgethi': (3280, 280)}
# O/B 型星受红化影响，B−V 推温度严重偏低：改用光谱型→温度（K）
OB = {'O': ([3, 5, 8, 9, 10], [44500, 40000, 35000, 32500, 29500]), 'B': ([0, 0.5, 1, 2, 3, 5, 7, 8, 9, 10], [29500, 27500, 25000, 21000, 18000, 15400, 13000, 12000, 10700, 9700])}
def spT(sp):
    m = re.match(r'^(?:s?d|sg|g)?([OB])(\d(?:\.\d)?)', (sp or '').strip())
    return float(np.interp(float(m[2]), *OB[m[1]])) if m else None
rows = list(csv.DictReader(open(get('hyg.csv'), newline='')))
F = lambda v, d=float('nan'): d if v is None or v == '' else float(v)
S = []      # dict(x,y,z, M, bv, hip, name…)
seen_hip = {}
extra_hip = {e[13]: e for e in EXTRA if e[13]}
for r in rows:
    d = F(r['dist']); M = F(r['absmag'])
    if r['hip'] and int(r['hip']) in NODIST:                       # 星座连线需要、但星表缺视差的亮星：用估计距离
        d0, d = d, NODIST[int(r['hip'])]; M = F(r['mag']) - 5*math.log10(d/10); r.update({k: F(r[k])/d0*d for k in 'xyz'})
    if not d < 99999 or math.isnan(M): continue
    hip = int(r['hip']) if r['hip'] else 0
    if hip in extra_hip: continue
    v = eq2world([F(r['x']), F(r['y']), F(r['z'])])
    mag = F(r['mag']); nm = r['proper'] or ''
    bv = F(r['ci'], 0.65)
    if nm == 'Sol': M, bv, mag = 4.83, 0.65, -26.74; v = np.zeros(3)
    if nm == 'Mira': M = 6.47 - 5*math.log10(d/10) - 3.0; mag = 3.5   # 取近极大亮度
    if nm == 'Cygnus X-1': v = v / np.linalg.norm(v) * 2220; d = 2220; M = mag - 5*math.log10(d/10) - 3.0
    if nm == 'Betelgeuse': pass
    sp0 = SPFIX.get(nm, r['spect'])
    S.append(dict(p=v, M=M, bv=min(max(bv, -0.4), 3.5), hip=hip, name=nm, mag=mag, d=d, sp=sp0, bayer=r['bayer'], flam=r['flam'], con=r['con'], gl=r['gl'], hd=r['hd']))
    if hip and hip not in seen_hip: seen_hip[hip] = S[-1]
print('HYG', len(rows), '→', len(S))
for en, cn, sub, ra, dec, d, V, bv, R, T, sp, desc, alias, hip in EXTRA:
    S.append(dict(p=radec(ra, dec, d), M=V - 5*math.log10(d/10), bv=bv, hip=hip or 0, name=en, mag=V, d=d, sp=sp, bayer='', flam='', con='', gl='', hd='', cn=cn, sub=sub, R=R if en != 'Luhman 16' else 0.087, T=T, desc=desc, alias=alias))
    if hip: seen_hip[hip] = S[-1]
exo = {r['hostname']: r for r in csv.DictReader(open(get('exo_hosts.csv')))}
for h, (cn, sub, desc) in EXO.items():
    r = exo.get(h)
    if not r: print('  缺系外行星宿主', h); continue
    d = F(r['dist']); 
    if h.startswith('PSR'): d = 710.0
    p = radec(F(r['ra']), F(r['dec']), d); T = F(r['teff'], 5000 if not h.startswith('PSR') else 28856); T = 28856 if h.startswith('PSR') else T
    # 与 HYG 里的同一颗星合并
    near = min(S, key=lambda s: float(((s['p']/max(s['d'], 1e-9) - p/d)**2).sum())); sep = math.degrees(float(np.linalg.norm(near['p']/max(near['d'], 1e-9) - p/d)))*3600
    V = F(r['vmag'], 25.0); bv = float(np.interp(T, [2500, 2900, 3500, 4500, 5000, 5800, 6500, 7500, 10000], [2.1, 1.85, 1.5, 1.1, 0.9, 0.65, 0.45, 0.28, 0.0]))
    en = {'KOI-351': 'Kepler-90', 'bet Pic': 'Beta Pictoris'}.get(h, h)
    info = dict(en=en, cn=cn, sub=sub, desc=desc, R=F(r['rad'], 0.15) if not h.startswith('PSR') else 1.5e-5, T=T, exo=int(float(r['np'])), xname=h)
    if sep < 60 and abs(near['mag'] - V) < 1.5 and not near['name'].startswith('Sol'):
        near.update(info); near['name'] = near['name'] or h
        if h in ('GJ 1214', 'LHS 1140'): near.update(p=p, d=d, M=near['mag'] - 5*math.log10(d/10))   # HYG 用旧视差，换成 Gaia
        print('  合并', h, near['hip'], f'{sep:.1f}″')
    else: S.append(dict(p=p, M=V - 5*math.log10(d/10), bv=bv, hip=0, name=h, mag=V, d=d, sp=r['sp'], bayer='', flam='', con='', gl='', hd='', **info))

# 重要性：地球上看得亮 或 本身光度高 → 排前面（低画质时先丢弃尾部）
S.sort(key=lambda s: -99 if s['name'] == 'Sol' else min(s['mag'], s['M'] + 6.0))
N = len(S); idx = {id(s): i for i, s in enumerate(S)}
P = np.array([s['p'] for s in S], '<f4'); M = np.array([round(np.clip(s['M'], -30, 30)*1000) for s in S], '<i2'); B = np.array([round(s['bv']*1000) for s in S], '<i2'); H = np.array([s['hip'] for s in S], '<u4')
os.makedirs(f'{ROOT}/data', exist_ok=True); os.makedirs(f'{ROOT}/textures/sky', exist_ok=True)
with open(f'{ROOT}/data/stars.bin', 'wb') as f: f.write(P.tobytes() + H.tobytes() + M.tobytes() + B.tobytes())
print('stars.bin', N, os.path.getsize(f'{ROOT}/data/stars.bin'))

# —— 星座连线（Stellarium modern，IAU 传统连线）——
sc = json.load(open(get('stellarium_modern.json'))); cons = []; miss = set()
for c in sc['constellations']:
    ab = c['id'].split()[-1]; seg = []
    for ln in c['lines']:
        ln = [h for h in ln if isinstance(h, int)]
        for a, b in zip(ln, ln[1:]):
            if a in seen_hip and b in seen_hip: seg += [idx[id(seen_hip[a])], idx[id(seen_hip[b])]]
            else: miss.update(h for h in (a, b) if h not in seen_hip)
    if not seg: print('空星座', ab); continue
    u = sorted(set(seg)); dirs = np.array([S[i]['p']/S[i]['d'] for i in u]); m = dirs.mean(0); m /= np.linalg.norm(m)
    cons.append(dict(id=ab, cn=CON[ab], en=c['common_name'].get('native', ab), dir=[round(float(x), 5) for x in m], seg=seg))
print('星座', len(cons), '缺星', miss)

# —— 命名恒星目标 ——
LY = 3.261563777
def teff(bv): return 4600*(1/(0.92*bv+1.7)+1/(0.92*bv+0.62))
def bc(T):
    x = math.log10(max(T, 2300))
    if x < 3.70: return -0.190537291496456e5+0.155144866764412e5*x-0.421278819301717e4*x*x+0.381476328422343e3*x**3
    if x < 3.90: return -0.370510203809015e5+0.385672629965804e5*x-0.150651486316025e5*x*x+0.261724637119416e4*x**3-0.170623810323864e3*x**4
    return -0.118115450538963e6+0.137145973583929e6*x-0.636233812100225e5*x*x+0.147412923562646e5*x**3-0.170587278406872e4*x**4+0.788731721804990e2*x**5
def fmt(v): return f'{v:.3g} ' if v < 100 else (f'{v:,.0f} ' if v < 1e4 else f'{float(f"{v/1e4:.3g}"):,.10g} 万')
def lyf(d): d *= LY; return f'{d:.2f} 光年' if d < 20 else (f'{d:.0f} 光年' if d < 1e4 else f'{d/1e4:.2f} 万光年')
T_ = []
for i, s in enumerate(S):
    nm = s['name']
    if not nm or nm == 'Sol': continue
    if 'cn' not in s and CN.get(nm) is None: continue
    if nm == "Babcock's star": continue
    lit = LIT.get(nm); T = s.get('T') or (lit[1] if lit else FIXTR[nm][0] if nm in FIXTR else spT(s['sp']) or teff(s['bv']))
    L = 10**(-0.4*(s['M'] + bc(T) - 4.74)); R = s.get('R') or (lit[0] if lit else math.sqrt(L)*(5772/T)**2)
    if nm in FIXTR: R = FIXTR[nm][1]
    if s.get('R') or lit or nm in FIXTR: L = R*R*(T/5772)**4
    b = s['bayer']; g = ''
    if b:
        q = b.split('-'); g = GREEK.get(q[0], ''); g += ('¹²³⁴⁵⁶⁷⁸⁹'[int(q[1])-1] if len(q) > 1 and q[1].isdigit() else '') if g else ''
    con = CON.get(s['con'], ''); bn = con + (g or (s['flam'] if s['flam'] else ''))
    sub = s.get('sub') or (bn if g or s['flam'] else con); cn = s.get('cn') or CN[nm]
    al = [x for x in {bn if (g or s['flam']) else '', s.get('xname', ''), nm, f"HIP {s['hip']}" if s['hip'] else '', f"HD {s['hd']}" if s['hd'] else '', s['gl'], *s.get('alias', [])} if x]
    for a, l in (('北斗一','Dubhe'),('北斗二','Merak'),('北斗三','Phecda'),('北斗四','Megrez'),('北斗五','Alioth'),('北斗六','Mizar'),('北斗七','Alkaid'),('勾陈一','Polaris'),('河鼓二','Altair'),('织女一','Vega'),('半人马座阿尔法','Rigil Kentaurus'),('大火','Antares'),('北斗七星','Dubhe')):
        if l == nm: al.append(a)
    desc = s.get('desc') or (lit[2] if lit else None)
    if not desc:
        sp = (s['sp'] or '?')[0]; kind = {'O':'炽热的蓝色','B':'蓝白色','A':'白色','F':'黄白色','G':'黄色','K':'橙色','M':'红色'}.get(sp, '')
        size = '超巨星' if R > 60 and L > 5e3 else '巨星' if R > 7 else '白矮星' if R < 0.03 else '亚巨星' if R > 3 and T < 7000 else '红矮星' if T < 3900 else '恒星'
        if size == '红矮星': kind = ''
        desc = f"位于{con or '银河系'}的一颗{kind}{size}，距离约 {lyf(s['d'])}，光度约为太阳的 {fmt(L)}倍，半径约为太阳的 {fmt(R)}倍。"
    nearstar = s['d'] < 4.5; near2 = s['d'] < 8
    pr = 14 + max(0, 4.2 - s['mag'])*7 + (18 if nearstar else 0) + (8 if s.get('desc') or lit else 0)
    T_.append(dict(i=i, cn=cn, en=s.get('en') or {'Onkaria': 'Orkaria'}.get(nm, nm), sub=sub, al=sorted(set(al)), R=round(R, 5), T=round(T), L=float(f'{L:.3g}'), d=round(s['d'], 4), m=round(s['mag'], 2), M=round(s['M'], 2), sp=s['sp'], desc=desc, pr=round(min(pr, 62)), **({'exo': s['exo']} if s.get('exo') else {})))
print('命名目标', len(T_), '未译', [s['name'] for s in S if s['name'] and s['name'] not in CN and 'cn' not in s][:0])
json.dump(dict(n=N, cons=cons, stars=T_, conNames=CON), open(f'{ROOT}/data/stars_meta.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print('stars_meta.json', os.path.getsize(f'{ROOT}/data/stars_meta.json'))

# —— 背景银河（银道坐标，中心 l=0，l 向左增加）：裁取 |b|<=50°，sqrt 编码 ——
def sky(src, width, out, q):
    import OpenEXR
    from PIL import Image
    from scipy.ndimage import gaussian_filter
    a = OpenEXR.File(get(src)).channels()['RGB'].pixels[..., :3].astype('f4'); H_, W_ = a.shape[:2]; z = W_/4096
    a *= z*z                                       # EXR 存的是每像素通量：8K 像素面积是 4K 的 1/4，换算到同一面亮度（实测比值 0.242）
    G_ = lambda x, s: gaussian_filter(x, s if x.ndim == 2 else (s, s, 0), mode=('nearest', 'wrap') if x.ndim == 2 else ('nearest', 'wrap', 'nearest'))
    # 压制残余点源：远亮于局部均值的像素收回去
    for c in range(3):
        for sg, k in ((3*z, 1.5), (1.2*z, 1.35)):
            a[..., c] = np.minimum(a[..., c], G_(a[..., c], sg)*k)
    # 低亮度处噪声大：按亮度在强平滑与原图之间混合
    lum = G_(a.mean(-1), 8*z)[..., None]; sm = G_(a, 9*z); md = G_(a, 2.0*z); a0 = G_(a, 0.6*z)
    k = np.clip((lum - 0.008)/0.03, 0, 1); k2 = np.clip((lum - 0.03)/0.05, 0, 1); a = sm*(1-k) + (md*(1-k2) + a0*k2)*k
    r0, r1 = int(H_*(40/180)), int(H_*(140/180)); a = a[r0:r1]
    # 去掉高银纬均匀底光，并按亮度压缩高光（保留色相，核球不削顶）
    a = np.maximum(a - 0.006, 0); L = a.max(-1, keepdims=True); a = a*(1.45/(L + 0.45))
    rng = np.random.default_rng(1); v = np.sqrt(np.clip(a, 0, 1))*255 + rng.random(a.shape)          # 抖动防色带
    im = Image.fromarray(v.clip(0, 255).astype('u1'))
    if im.size[0] != width or im.size[1] % 4: im = im.resize((width, round(width/3.6/4)*4), Image.LANCZOS)
    p = f'{ROOT}/textures/sky/{out}'; im.save(p, quality=q, optimize=True); print(out, im.size, os.path.getsize(p))
if '--nosky' not in sys.argv:
    sky('milkyway_gal.exr', 4096, 'milkyway.jpg', 88)
    if '--sky8k' in sys.argv: sky('milkyway_gal_8k.exr', 8192, 'milkyway_8k.jpg', 88)
