import {SQL} from "bun";
import {mkdir,chmod,readdir,writeFile,readFile,rm} from "node:fs/promises";
import {randomBytes,createHash} from "node:crypto";
import {join} from "node:path";
const VERSION=2,VERSION_NAME="1.1.0",revision=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(revision||""))throw Error("Informe o commit exato da versão Android");
const source="https://raw.githubusercontent.com/GuindaSilva/Guindasilva/"+revision+"/apps/android-twco/";
const sql=new SQL(Bun.env.TWCO_DATABASE_URL,{max:1,connectionTimeout:10});
const dir="/tmp/twco-android-build-"+randomBytes(6).toString("hex");
const hash=b=>createHash("sha256").update(b).digest("hex");
async function get(url,path){const r=await fetch(url,{signal:AbortSignal.timeout(180000)});if(!r.ok)throw Error("Download "+r.status+" "+new URL(url).hostname);await Bun.write(path,r);if(!await Bun.file(path).exists())throw Error("Download ausente")}
function run(args,options={}){const r=Bun.spawnSync(args,{stdout:"inherit",stderr:"inherit",...options});if(r.exitCode!==0)throw Error("Falha: "+args[0]+" (código "+r.exitCode+")")}
async function locate(root,name){for(const ent of await readdir(root,{withFileTypes:true})){const p=join(root,ent.name);if(ent.isFile()&&ent.name===name)return p;if(ent.isDirectory()){const f=await locate(p,name);if(f)return f}}return null}
async function main(){
 await sql`CREATE TABLE IF NOT EXISTS twco_android_release (version_code integer PRIMARY KEY,version_name text NOT NULL,apk_b64 text NOT NULL,sha256 text NOT NULL,size integer NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`;
 const [existing]=await sql`SELECT version_code,version_name,size,sha256 FROM twco_android_release WHERE version_code=${VERSION}`;if(existing){console.log("TWCO APK already published",JSON.stringify(existing));return}
 await mkdir(dir,{recursive:true,mode:0o700});const src=join(dir,"src"),res=join(dir,"res"),classes=join(dir,"classes"),dex=join(dir,"dex"),platform=join(dir,"platform"),tools=join(dir,"tools"),jdk=join(dir,"jdk");
 for(const p of [src,res,classes,dex,platform,tools,jdk,join(res,"drawable"),join(src,"br/com/tweco/mecanico")])await mkdir(p,{recursive:true});
 let java=Bun.which("java"),javac=Bun.which("javac"),jar=Bun.which("jar"),keytool=Bun.which("keytool");
 if(!java||!javac||!jar||!keytool){console.log("TWCO Android: preparing JDK 17");await get("https://corretto.aws/downloads/latest/amazon-corretto-17-x64-linux-jdk.tar.gz",join(dir,"jdk.tar.gz"));run(["tar","-xzf",join(dir,"jdk.tar.gz"),"-C",jdk,"--strip-components=1"]);java=join(jdk,"bin/java");javac=join(jdk,"bin/javac");jar=join(jdk,"bin/jar");keytool=join(jdk,"bin/keytool")}
 console.log("TWCO Android: preparing SDK 35");
 await Promise.all([get("https://dl.google.com/android/repository/platform-35_r02.zip",join(dir,"platform.zip")),get("https://dl.google.com/android/repository/build-tools_r35_linux.zip",join(dir,"tools.zip")),get(source+"AndroidManifest.xml",join(dir,"AndroidManifest.xml")),get(source+"res/drawable/ic_launcher.xml",join(res,"drawable/ic_launcher.xml")),get(source+"src/br/com/tweco/mecanico/MainActivity.java",join(src,"br/com/tweco/mecanico/MainActivity.java")),get(source+"src/br/com/tweco/mecanico/AppFiles.java",join(src,"br/com/tweco/mecanico/AppFiles.java"))]);
 run([jar,"xf",join(dir,"platform.zip")],{cwd:platform});run([jar,"xf",join(dir,"tools.zip")],{cwd:tools});
 const android=await locate(platform,"android.jar"),aapt=await locate(tools,"aapt2"),d8=await locate(tools,"d8.jar"),align=await locate(tools,"zipalign"),signer=await locate(tools,"apksigner.jar");if(!android||!aapt||!d8||!align||!signer)throw Error("SDK incompleto");
 await chmod(aapt,0o755);await chmod(align,0o755);
 const unsigned=join(dir,"unsigned.apk"),aligned=join(dir,"aligned.apk"),apk=join(dir,"twco-mecanico.apk"),keyfile=join(dir,"release.p12");
 run([aapt,"compile","--dir",res,"-o",join(dir,"resources.zip")]);
 run([aapt,"link","-I",android,"--manifest",join(dir,"AndroidManifest.xml"),"-o",unsigned,join(dir,"resources.zip")]);
 run([javac,"-source","8","-target","8","-encoding","UTF-8","-classpath",android,"-d",classes,join(src,"br/com/tweco/mecanico/MainActivity.java"),join(src,"br/com/tweco/mecanico/AppFiles.java")]);
 run([jar,"cf",join(dir,"classes.jar"),"-C",classes,"."]);
 run([java,"-cp",d8,"com.android.tools.r8.D8","--min-api","26","--lib",android,"--output",dex,join(dir,"classes.jar")]);
 run([jar,"uf",unsigned,"-C",dex,"classes.dex"]);run([align,"-f","4",unsigned,aligned]);
 await sql`CREATE TABLE IF NOT EXISTS twco_android_signing (id integer PRIMARY KEY CHECK(id=1),keystore_b64 text NOT NULL,passphrase text NOT NULL)`;
 const sign=await sql.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(3948271)`;let [key]=await tx`SELECT keystore_b64,passphrase FROM twco_android_signing WHERE id=1`;if(!key){const passphrase=randomBytes(32).toString("hex");run([keytool,"-genkeypair","-alias","twco","-keyalg","RSA","-keysize","3072","-validity","10000","-storetype","PKCS12","-keystore",keyfile,"-storepass:env","TWCO_APK_KEYPASS","-keypass:env","TWCO_APK_KEYPASS","-dname","CN=TWCO Android Release,O=TWCO,C=BR"],{env:{...process.env,TWCO_APK_KEYPASS:passphrase}});const keystore_b64=(await readFile(keyfile)).toString("base64");await tx`INSERT INTO twco_android_signing(id,keystore_b64,passphrase) VALUES(1,${keystore_b64},${passphrase})`;key={keystore_b64,passphrase}}return key});
 await writeFile(keyfile,Buffer.from(sign.keystore_b64,"base64"),{mode:0o600});
 run([java,"-jar",signer,"sign","--ks",keyfile,"--ks-key-alias","twco","--ks-pass","env:TWCO_APK_KEYPASS","--key-pass","env:TWCO_APK_KEYPASS","--out",apk,aligned],{env:{...process.env,TWCO_APK_KEYPASS:sign.passphrase}});
 run([java,"-jar",signer,"verify","--verbose","--print-certs",apk]);run([align,"-c","4",apk]);run([aapt,"dump","badging",apk]);
 const bytes=await readFile(apk),sha256=hash(bytes),size=bytes.length,apk_b64=bytes.toString("base64");
 if(size<5000||size>50000000)throw Error("APK size inválido");
 await sql`INSERT INTO twco_android_release(version_code,version_name,apk_b64,sha256,size) VALUES(${VERSION},${VERSION_NAME},${apk_b64},${sha256},${size}) ON CONFLICT DO NOTHING`;
 console.log("TWCO APK published",JSON.stringify({versionCode:VERSION,versionName:VERSION_NAME,size,sha256}));
}
try{await main()}finally{await sql.close();await rm(dir,{recursive:true,force:true})}
